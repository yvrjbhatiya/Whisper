# Whisper

Whisper is a responsive real-time chat application for conversations with friends, groups, and private rooms. It combines a React user interface with an Express, Socket.IO, and MongoDB backend.

**Live app:** [whisperit.vercel.app](https://whisperit.vercel.app/)

## Features

- Secure user registration and login
- Instant messaging powered by Socket.IO
- Public rooms, private rooms, and direct messages
- Persistent message history stored in MongoDB
- Voice messages, emoji support, and user avatars
- Edit and delete your own messages
- Delivery/read indicators and online presence
- Responsive interface with light and accessible graphite dark themes

## Tech stack

| Area | Technology |
| --- | --- |
| Frontend | React, Vite, Tailwind CSS |
| Backend | Node.js, Express |
| Real-time communication | Socket.IO |
| Database | MongoDB with Mongoose |

## Getting started

### Prerequisites

- Node.js 18 or later
- npm
- A MongoDB connection string (local MongoDB or MongoDB Atlas)

### 1. Clone the repository

```bash
git clone https://github.com/yvrjbhatiya/Whisper.git
cd Whisper
```

### 2. Configure the backend

Create `backend/.env` and add your MongoDB connection string:

```env
MONGO=mongodb://127.0.0.1:27017/whisper
PORT=5000
```

Install the backend dependencies and start the server:

```bash
cd backend
npm install
npm start
```

The backend runs on `http://localhost:5000` by default.

### 3. Configure and run the frontend

Open a second terminal. From the project root, create `frontend/.env` with the local backend URL:

```env
VITE_API_URL=http://localhost:5000
```

Then install and start the frontend:

```bash
cd frontend
npm install
npm run dev
```

Vite will print the local address to open in your browser (normally `http://localhost:5173`).

## Available scripts

### Frontend

```bash
npm run dev      # Start the Vite development server
npm run build    # Create a production build
npm run preview  # Preview the production build locally
npm run lint     # Check code quality with ESLint
```

### Backend

```bash
npm start        # Start the Express and Socket.IO server
```

## Project structure

```text
Whisper/
├── backend/     # Express API, Socket.IO server, and MongoDB models
└── frontend/    # React and Tailwind CSS client
```

## Deployment

The frontend is deployed on Vercel. Set `VITE_API_URL` to the URL of your deployed backend before building the frontend for production.

## Android

The React client can be packaged as an Android app with Capacitor. Before building, set `VITE_API_URL` to the public **HTTPS** URL of the deployed backend; an Android device cannot reach a local `localhost` backend.

```bash
cd frontend
npm install
npm run android:sync
npm run android:open
```

Open the generated `android/` directory in Android Studio to run it on a device or create a signed release bundle. The app requests microphone access only when a user records a voice message.
