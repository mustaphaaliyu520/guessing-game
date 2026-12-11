# Live Guessing Arena

A real-time multiplayer guessing game built with **Node.js**, **NestJS**, and **Socket.IO**, featuring a chat-style interface and pure in-memory session state.

## Features

- **Session & Lobby Management:** Create a room with a shareable session code, see live player counts, and join only while a round is not in progress.
- **Game Master Flow:** Requires more than 2 players (at least 3) before starting a round. The Game Master sets a question and answer.
- **Gameplay Rules:**
  - Each player gets **3 attempts** per round and a **60-second** timer.
  - First correct guess awards **10 points**, locks further guesses, notifies the winner (`You have won!`) and other players, and reveals the answer.
  - If the 60-second timer expires with no winner, guesses lock, no points are awarded, and the answer is revealed.
- **Role Rotation & Cleanup:** After a round ends, the Game Master role rotates to the next connected player. When all players leave, the session is deleted from memory.

## Local Setup

```bash
npm install
npm run start:dev
