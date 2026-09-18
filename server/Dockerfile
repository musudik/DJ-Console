FROM node:22-alpine
RUN apk add --no-cache python3 py3-pip ffmpeg && pip3 install --break-system-packages yt-dlp
WORKDIR /app
COPY index.js package.json ./
ENV PORT=8787
EXPOSE 8787
CMD ["node", "index.js"]
