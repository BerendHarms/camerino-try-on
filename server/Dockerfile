FROM node:22-alpine
WORKDIR /app
# The server has no npm dependencies, so there is nothing to install.
COPY package.json index.mjs ./
COPY src ./src
ENV NODE_ENV=production \
    CAMERINO_HOST=0.0.0.0 \
    CAMERINO_DATA_DIR=/data \
    PORT=8080
EXPOSE 8080
CMD ["node", "index.mjs"]
