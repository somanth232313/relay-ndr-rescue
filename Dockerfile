FROM node:24-bookworm-slim
WORKDIR /srv/relay
ENV HOST=0.0.0.0 PORT=3000 DATA_DIR=/srv/data NODE_ENV=production
RUN mkdir -p /srv/data && chown node:node /srv/data
COPY *.mjs package.json ./
COPY public/ ./public/
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","server.mjs"]
