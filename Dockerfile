FROM node:24-alpine
RUN apk add --no-cache antiword unzip tzdata
ENV TZ=Asia/Jerusalem NODE_ENV=production NODE_OPTIONS=--no-warnings DATA_DIR=/data PORT=8787
WORKDIR /app
COPY server.mjs ./
COPY lib ./lib
COPY public ./public
VOLUME /data
EXPOSE 8787
USER node
CMD ["node", "server.mjs"]
