# Program files only: the player selects their own disc in the browser. Context made by tools/port/web/image.sh.
FROM nginx:1.28.0-alpine@sha256:30f1c0d78e0ad60901648be663a710bdadf19e4c10ac6782c235200619158284
COPY nginx.conf /etc/nginx/conf.d/default.conf
RUN rm -r /usr/share/nginx/html
COPY html /usr/share/nginx/html
HEALTHCHECK --interval=10s --timeout=2s --start-period=5s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1/version.txt || exit 1
