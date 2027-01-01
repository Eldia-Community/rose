# Rose dans un conteneur, pour l'héberger où vous voulez.
# Ce qu'elle retient est dans /app/donnees : montez-y un volume.
FROM node:26-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY images ./images
COPY src ./src
CMD ["node", "src/index.ts"]
