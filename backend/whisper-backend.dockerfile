FROM node:22-bookworm-slim
ENV NODE_ENV=production

WORKDIR /usr/src/app

COPY package*.json ./

RUN npm ci --omit=dev

COPY . ./

EXPOSE 5000

CMD [ "npm", "start" ]
