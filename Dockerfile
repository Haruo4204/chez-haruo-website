FROM node:20-bookworm-slim

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    FEEDBACK_FILE=/var/data/feedback.json

WORKDIR /app
COPY --chown=node:node index.html styles.css script.js favicon.svg wordmark.svg server.js package.json ./
RUN mkdir -p /var/data && chown -R node:node /var/data

USER node
EXPOSE 3000
VOLUME ["/var/data"]
HEALTHCHECK --interval=30s --timeout=4s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.js"]
