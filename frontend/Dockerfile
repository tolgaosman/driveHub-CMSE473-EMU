FROM node:22-alpine AS builder

WORKDIR /workspace
COPY shared ./shared
WORKDIR /workspace/frontend
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm install
COPY frontend .
ENV BACKEND_URL=http://backend:8000
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /workspace/frontend
ENV NODE_ENV=production
ENV BACKEND_URL=http://backend:8000
COPY --from=builder /workspace/shared /workspace/shared
COPY --from=builder /workspace/frontend/.next ./.next
COPY --from=builder /workspace/frontend/package.json ./package.json
COPY --from=builder /workspace/frontend/node_modules ./node_modules
COPY --from=builder /workspace/frontend/next.config.mjs ./next.config.mjs

EXPOSE 3000
CMD ["npm", "run", "start"]
