/* Only this dedicated worker owns the synchronous OPFS handle. */
const PACK_FORMAT_VERSION = 1;
let handle;
onmessage = async ({data}) => {
  if (data.type) {
    try {
      if (data.type === 'build' || data.type === 'manifest' || data.type === 'migrate' || data.type === 'host') await build(data);
      else {
        const root = await navigator.storage.getDirectory();
        if (data.type === 'clear') {
          await released(root);
          try { await root.removeEntry('dw1', {recursive: true}); }
          catch (e) { if (e.name !== 'NotFoundError') throw e; }
          postMessage({ready: true});
        } else if (data.type === 'status') {
          let sha256 = '', stale = false, newer = false;
          try {
            const dir = await root.getDirectoryHandle('dw1');
            await recoverPack(dir);
            const pack = await (await dir.getFileHandle('us.pack')).getFile();
            const header = new Uint8Array(await pack.slice(0, 12).arrayBuffer());
            if (header.length !== 12 || new TextDecoder().decode(header.subarray(0, 8)) !== 'DW1PACK\0')
              throw Error('Invalid Pack header');
            const version = new DataView(header.buffer).getUint32(8, true);
            stale = version < PACK_FORMAT_VERSION; newer = version > PACK_FORMAT_VERSION;
            sha256 = (await (await (await dir.getFileHandle('us.pack.sha256')).getFile()).text()).trim();
            if (!pack.size || !/^[a-f0-9]{64}$/.test(sha256)) sha256 = '';
          } catch (e) { if (e.name !== 'NotFoundError') throw e; }
          postMessage({ready: true, sha256, stale, newer});
        } else throw Error('unknown worker request');
      }
    } catch (e) { postMessage({error: e.message}); }
    return;
  }
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('dw1');
    const file = await dir.getFileHandle('us.pack');
    handle = await file.createSyncAccessHandle();
    const memory = new Uint8Array(data.memory);
    const words = new Int32Array(data.memory, data.address, 10);
    const shutdown = data.shutdown && new Int32Array(data.shutdown);
    const closed = () => shutdown && Atomics.load(shutdown, 0);
    const size = handle.getSize();
    Atomics.store(words, 6, size >>> 0);
    Atomics.store(words, 7, Math.floor(size / 4294967296));
    postMessage({ready: true});
    // A bounded wait also observes shutdown if its notification races with entering the wait.
    for (;;) {
      while (Atomics.load(words, 0) !== 1 && !closed()) Atomics.wait(words, 0, 0, 100);
      if (closed()) break;
      if (data.delay) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, data.delay);
      try {
        const offset = (words[1] >>> 0) + (words[2] >>> 0) * 4294967296;
        const length = words[3] >>> 0, dest = words[4] >>> 0;
        if (!Number.isSafeInteger(offset) || offset > size || length > size - offset ||
            dest > memory.length || length > memory.length - dest) throw Error('range');
        const count = handle.read(memory.subarray(dest, dest + length), {at: offset});
        if (count !== length) throw Error('short read', {cause: `${count} of ${length} bytes at ${offset}, file size now ${handle.getSize()}`});
        Atomics.store(words, 5, 0);
      } catch (e) {
        // io_read reports the code; the page status gets the details.
        Atomics.store(words, 5, e.message === 'range' ? 1 : e.message === 'short read' ? 2 : 3);
        postMessage({log: `io_worker: read failed: ${e.message}${e.cause ? ' (' + e.cause + ')' : ''}`});
      }
      Atomics.store(words, 0, 2);
      Atomics.notify(words, 0);
      // Sleep through the response state; the next request also notifies this address.
      while (Atomics.load(words, 0) === 2 && !closed()) Atomics.wait(words, 0, 2, 100);
    }
    handle.close();
    handle = null;
    postMessage({closed: true});
  } catch (error) {
    if (handle) handle.close();
    postMessage({error: 'cannot open dw1/us.pack: ' + error.message});
  }
};

// 'host' copies the Pack the server offers, through the same checks: the previous one stays until the new one is complete.
// WORKERFS reads File slices synchronously; the output node stores no Pack bytes in MEMFS.
async function build(data) {
  let output, dir;
  try {
    let files = data.files || [];
    if (data.type === 'migrate') {
      const root = await navigator.storage.getDirectory();
      await released(root);
      const old = await (await root.getDirectoryHandle('dw1')).getFileHandle('us.pack');
      files = [await old.getFile()];
    }
    const bins = files.filter(f => /\.bin$/i.test(f.name));
    const cues = files.filter(f => /\.cue$/i.test(f.name));
    // Only select an input here. The C parser owns cue, sector and Manifest validation.
    const image = data.type === 'migrate' ? files[0] : cues.length === 1 ? cues[0] : bins.length === 1 ? bins[0] :
      files.length === 1 && /\.iso$/i.test(files[0].name) ? files[0] : null;
    if (data.type !== 'host' && (!image || data.type !== 'migrate' && (cues.length > 1 || bins.length !== 1 && !/\.iso$/i.test(image.name))))
      throw Error('Seleccione un único .bin y, opcionalmente, su .cue');
    if (new Set(files.map(f => f.name)).size !== files.length) throw Error('Nombres de archivo duplicados');
    importScripts('/dw1_pack.js');
    let messages = [], printed = [];
    const module = await createPackModule({noInitialRun: true,
      print: text => printed.push(text), printErr: text => messages.push(text)});
    const {FS, WORKERFS} = module;
    FS.mkdir('/in'); FS.mkdir('/manifest'); FS.mkdir('/out');
    FS.mount(WORKERFS, {files}, '/in');
    let progress = 0, last = 0;
    const inputSize = bins[0]?.size || image?.size;
    // Reserve half the bar for the Pack reread and the final unit for the commit.
    const total = 1000;
    postMessage({progress: 0, total});
    for (const file of files) {
      const node = FS.lookupPath('/in/' + file.name).node;
      const read = node.stream_ops.read;
      // Amortize FileReaderSync IPC without buffering an image. libc asks for small sectors.
      const cache = new Uint8Array(65536);
      let cacheAt = -1, cached = 0;
      node.stream_ops = {...node.stream_ops, read(stream, buffer, offset, length, position) {
        let copied = 0;
        while (copied < length) {
          const at = Math.floor(position / cache.length) * cache.length;
          if (at !== cacheAt) {
            cached = read(stream, cache, 0, cache.length, at); cacheAt = at;
            if (/\.bin$/i.test(file.name) || file === image && !bins.length) progress += cached;
            if (performance.now() - last > 100) {
              postMessage({progress: Math.min(progress / inputSize, 1) * 500, total}); last = performance.now();
            }
          }
          const start = position - cacheAt;
          const count = Math.min(length - copied, cached - start);
          if (count <= 0) break;
          buffer.set(cache.subarray(start, start + count), offset + copied);
          copied += count; position += count;
        }
        return copied;
      }};
    }

    const call = args => {
      messages = []; printed = [];
      const code = module.callMain(args);
      if (code) throw Error(messages.join('\n') || 'dw1-pack: exit ' + code);
    };
    if (data.type === 'manifest') {
      call(['manifest', '/in/' + image.name, '/manifest/us.tsv']);
      postMessage({ready: true, manifest: FS.readFile('/manifest/us.tsv', {encoding:'utf8'})});
      return;
    }
    if (data.manifest) FS.writeFile('/manifest/us.tsv', data.manifest);
    const root = await navigator.storage.getDirectory();
    await released(root);
    dir = await root.getDirectoryHandle('dw1', {create: true});
    const tmp = await dir.getFileHandle('us.pack.tmp', {create: true});
    output = await tmp.createSyncAccessHandle();
    output.truncate(0);
    FS.writeFile('/out/us.pack.tmp', new Uint8Array());
    const node = FS.lookupPath('/out/us.pack.tmp').node;
    node.node_ops = {...node.node_ops, setattr(n, attr) {
      if (attr.size !== undefined) { output.truncate(attr.size); n.usedBytes = attr.size; }
    }};
    let hashing = false, hashed = 0, packSize = 0;
    node.stream_ops = {...node.stream_ops,
      write(stream, buffer, offset, length, position) {
        const count = output.write(buffer.subarray(offset, offset + length), {at: position});
        node.usedBytes = Math.max(node.usedBytes, position + count);
        return count;
      },
      read(stream, buffer, offset, length, position) {
        const count = output.read(buffer.subarray(offset, offset + length), {at: position});
        if (hashing) {
          hashed += count;
          if (performance.now() - last > 100) {
            postMessage({progress: 500 + Math.min(hashed / packSize, 1) * 499, total, phase:'sha256'});
            last = performance.now();
          }
        }
        return count;
      }
    };
    if (data.type === 'host') {
      const response = await fetch(data.url);
      if (!response.ok) throw Error('HTTP ' + response.status);
      const size = Number(response.headers.get('Content-Length')), reader = response.body.getReader();
      let offset = 0;
      for (let chunk; !(chunk = await reader.read()).done; offset += chunk.value.length) {
        if (output.write(chunk.value, {at: offset}) !== chunk.value.length) throw Error('short write');
        if (size && performance.now() - last > 100) {
          postMessage({progress: Math.min(offset / size, 1) * 500, total}); last = performance.now();
        }
      }
      node.usedBytes = offset;
    } else if (data.type === 'migrate')
      call(['migrate', '/in/' + image.name, '/manifest/us.tsv', '/out/us.pack']);
    else
      call(['build', '/in/' + image.name, '/manifest/us.tsv', '/out/us.pack']);
    hashing = true; packSize = output.getSize(); last = -Infinity;
    postMessage({progress: 500, total, phase:'sha256'});
    call(['sha256', data.type === 'host' ? '/out/us.pack.tmp' : '/out/us.pack']);
    postMessage({progress: 999, total});
    const sha256 = printed.find(text => /^[a-f0-9]{64}$/.test(text));
    if (!sha256) throw Error('dw1-pack: missing SHA-256');
    if (data.type === 'host' && sha256 !== data.sha256) throw Error('la descarga no coincide con el SHA-256 del servidor');
    output.flush(); output.close(); output = null;
    await commitPack(dir, tmp, sha256);
    postMessage({progress: total, total});
    postMessage({ready: true, sha256});
  } finally {
    if (output) output.close();
    if (dir) {
      try { await dir.removeEntry('us.pack.tmp'); }
      catch (e) { if (e.name !== 'NotFoundError') throw e; }
    }
  }
}

// Keep the previous file until both new names have committed. No Pack bytes are copied. The hash is written first: a
// us.pack.sha256.tmp without a us.pack.tmp means that us.pack is already the new one (see recoverPack).
async function commitPack(dir, tmp, sha256) {
  let previous, moved = false, replaced = false;
  try {
    const file = await dir.getFileHandle('us.pack.sha256.tmp', {create:true});
    const sidecar = await file.createSyncAccessHandle();
    try {
      const bytes = new TextEncoder().encode(sha256 + '\n');
      sidecar.truncate(0);
      if (sidecar.write(bytes) !== bytes.length) throw Error('short sidecar write');
      sidecar.flush();
    } finally { sidecar.close(); }
    try { previous = await dir.getFileHandle('us.pack'); }
    catch (e) { if (e.name !== 'NotFoundError') throw e; }
    if (previous) { await previous.move('us.pack.previous'); moved = true; }
    await tmp.move('us.pack'); replaced = true;
    await file.move('us.pack.sha256');
  } catch (e) {
    if (replaced) await dir.removeEntry('us.pack');
    if (moved) await previous.move('us.pack');
    throw e;
  } finally {
    try { await dir.removeEntry('us.pack.sha256.tmp'); }
    catch (e) { if (e.name !== 'NotFoundError') throw e; }
  }
  if (moved) await dir.removeEntry('us.pack.previous');
}

// A page that ran the game may still be tearing down its reader worker, whose sync handle locks
// us.pack for a moment after navigation. Wait (bounded) until the Pack can be opened.
async function released(root) {
  let file;
  try { file = await (await root.getDirectoryHandle('dw1')).getFileHandle('us.pack'); }
  catch (e) { if (e.name === 'NotFoundError') return; throw e; }
  for (let i = 0; ; i++) {
    try { (await file.createSyncAccessHandle()).close(); return; }
    catch (e) {
      if (e.name !== 'NoModificationAllowedError' || i === 50) throw e;
      await new Promise(r => setTimeout(r, 100));
    }
  }
}

// Recover an interrupted rename before inspecting the header. Locked leftovers are harmless.
async function recoverPack(dir) {
  let pack, previous;
  const get = async name => {
    try { return await dir.getFileHandle(name); }
    catch (e) { if (e.name !== 'NotFoundError') throw e; }
  };
  pack = await get('us.pack'); previous = await get('us.pack.previous');
  if (!pack && previous) await previous.move('us.pack');
  const sidecar = await get('us.pack.sha256.tmp');
  if (pack && sidecar && !await get('us.pack.tmp') && /^[a-f0-9]{64}\s*$/.test(await (await sidecar.getFile()).text()))
    await sidecar.move('us.pack.sha256'); // interrupted between the two renames
  for (const name of ['us.pack.previous', 'us.pack.tmp', 'us.pack.sha256.tmp']) {
    try { await dir.removeEntry(name); }
    catch (e) { if (!['NotFoundError', 'NoModificationAllowedError'].includes(e.name)) throw e; }
  }
}
