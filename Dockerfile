FROM node:20-alpine
WORKDIR /app
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public
COPY scripts ./scripts
COPY test ./test
ENV PORT=3000
EXPOSE 3000
CMD ["node", "server.js"]
