# Imagen de RemoteMongo: Node 20 con el servidor y sus estáticos ya dentro.
FROM node:20-alpine AS dependencias
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:20-alpine
LABEL org.opencontainers.image.title="RemoteMongo" \
      org.opencontainers.image.description="Servidor remoteStorage sobre MongoDB" \
      org.opencontainers.image.url="https://github.com/HermenegildoFoofur/RemoteMongo" \
      org.opencontainers.image.source="https://github.com/HermenegildoFoofur/RemoteMongo" \
      org.opencontainers.image.licenses="MIT"

ENV NODE_ENV=production \
    RM_PORT=8790

WORKDIR /app
COPY --from=dependencias /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY web ./web
COPY scripts ./scripts
COPY README.md LICENSE ./

# state/ guarda la configuración y la clave de cifrado: va en un volumen.
RUN mkdir -p /app/state && chown -R node:node /app
USER node
VOLUME ["/app/state"]
EXPOSE 8790

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.RM_PORT||8790)+'/salud').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/servidor.js"]
