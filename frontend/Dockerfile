# 1. 依存関係のインストールステージ
FROM node:20-alpine AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app
COPY package*.json ./
# package-lock.jsonがない場合を考慮しnpm installを使用
RUN npm install

# 2. ビルドステージ
FROM node:20-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# ビルド時に埋め込む環境変数を引数として定義
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_BULK_MATCH_LAB=0
ARG NEXT_PUBLIC_BULK_MATCH_SAVE=0

ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_BULK_MATCH_LAB=$NEXT_PUBLIC_BULK_MATCH_LAB
ENV NEXT_PUBLIC_BULK_MATCH_SAVE=$NEXT_PUBLIC_BULK_MATCH_SAVE
# The production build context excludes the optional digit template.
ENV NEXT_PUBLIC_BULK_MATCH_DIGIT_BANK_DISABLED=1
ENV NODE_ENV=production

RUN npm run build

# 3. 実行用ステージ
FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

# 実行に必要な最小限のファイルをコピー
COPY --from=builder /app/public ./public
COPY --from=builder /app/content ./content
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json

EXPOSE 3000

# サーバー起動
CMD ["npm", "start"]
