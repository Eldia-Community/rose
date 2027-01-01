# Rose dans un conteneur, pour l'héberger où vous voulez.
# Ce qu'elle retient est dans /app/donnees : montez-y un volume.
# Son tableau de bord écoute sur le port 8770, ou sur celui que donne l'hébergeur.
FROM node:26-slim
ENV NODE_ENV=production PORT=8770
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY images ./images
COPY src ./src
COPY web ./web
EXPOSE 8770
CMD ["node", "src/index.ts"]
