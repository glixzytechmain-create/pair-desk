FROM node:20-alpine

WORKDIR /app

# Install dependencies
COPY package*.json ./
RUN npm install

# Copy application files
COPY tsconfig.json ./
COPY src ./src
COPY public ./public

# Ensure data directory exists for persistent auth & messages
RUN mkdir -p data

EXPOSE 3005

CMD ["npm", "start"]
