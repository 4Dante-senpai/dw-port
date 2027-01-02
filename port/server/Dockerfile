# Accounts service (AD-19). Context: this directory. Keys are never in the image: they are mounted (DW1_SECRETS_DIR).
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
WORKDIR /app
COPY --chmod=644 db.mjs server.mjs cli.mjs oidc.mjs fake.mjs ./
# New volumes take this owner.
RUN mkdir /data /backup /secrets && chown node:node /data /backup /secrets
USER node
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --start-period=5s --start-interval=1s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1:${DW1_API_PORT:-8080}/api/status || exit 1
CMD ["node", "server.mjs"]
