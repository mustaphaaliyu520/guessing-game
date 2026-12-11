import { Injectable } from '@nestjs/common';
import {
  GameSession,
  Player,
  PublicSessionState,
  sanitizeText,
} from './game.types';

@Injectable()
export class GameService {
  private sessions = new Map<string, GameSession>();
  private socketToSession = new Map<string, string>();

  private generateSessionCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    do {
      code = Array.from({ length: 6 }, () =>
        chars.charAt(Math.floor(Math.random() * chars.length)),
      ).join('');
    } while (this.sessions.has(code));
    return code;
  }

  createSession(socketId: string, rawUsername: string): { session?: GameSession; error?: string } {
    const username = sanitizeText(rawUsername, 24);
    if (!username) return { error: 'Username is required.' };

    if (this.socketToSession.has(socketId)) {
      return { error: 'You are already in an active session.' };
    }

    const sessionId = this.generateSessionCode();
    const host: Player = {
      id: socketId,
      username,
      score: 0,
      attemptsLeft: 3,
    };

    const session: GameSession = {
      id: sessionId,
      gameMasterId: socketId,
      status: 'WAITING',
      players: new Map([[socketId, host]]),
      playerOrder: [socketId],
      question: null,
      answer: null,
      timer: null,
      endsAt: null,
    };

    this.sessions.set(sessionId, session);
    this.socketToSession.set(socketId, sessionId);
    return { session };
  }

  joinSession(
    socketId: string,
    rawSessionId: string,
    rawUsername: string,
  ): { session?: GameSession; player?: Player; error?: string } {
    const sessionId = sanitizeText(rawSessionId, 10).toUpperCase();
    const username = sanitizeText(rawUsername, 24);

    if (!sessionId || !username) {
      return { error: 'Session code and username are required.' };
    }

    if (this.socketToSession.has(socketId)) {
      return { error: 'You are already in an active session.' };
    }

    const session = this.sessions.get(sessionId);
    if (!session) {
      return { error: 'Game session not found.' };
    }

    if (session.status === 'IN_PROGRESS') {
      return { error: 'Cannot join: a round is currently in progress.' };
    }

    const nameTaken = Array.from(session.players.values()).some(
      (p) => p.username.toLowerCase() === username.toLowerCase(),
    );
    if (nameTaken) {
      return { error: 'That username is already taken in this session.' };
    }

    const player: Player = {
      id: socketId,
      username,
      score: 0,
      attemptsLeft: 3,
    };

    session.players.set(socketId, player);
    session.playerOrder.push(socketId);
    this.socketToSession.set(socketId, sessionId);

    return { session, player };
  }

  startGame(
    socketId: string,
    rawQuestion: string,
    rawAnswer: string,
    onTimeout: (sessionId: string) => void,
  ): { session?: GameSession; error?: string } {
    const session = this.getSessionBySocket(socketId);
    if (!session) return { error: 'Session not found.' };

    if (session.gameMasterId !== socketId) {
      return { error: 'Only the Game Master can start the game.' };
    }

    if (session.status === 'IN_PROGRESS') {
      return { error: 'Game is already in progress.' };
    }

    // Strict check: "there must be more than two players before game session starts"
    if (session.players.size <= 2) {
      return { error: 'More than 2 players (minimum 3) are required to start.' };
    }

    const question = sanitizeText(rawQuestion, 200);
    const answer = sanitizeText(rawAnswer, 80);

    if (!question || !answer) {
      return { error: 'Both a valid question and answer are required.' };
    }

    session.status = 'IN_PROGRESS';
    session.question = question;
    session.answer = answer;
    session.endsAt = Date.now() + 60_000;

    // Reset attempts to 3 for all players
    for (const player of session.players.values()) {
      player.attemptsLeft = 3;
    }

    if (session.timer) clearTimeout(session.timer);
    session.timer = setTimeout(() => onTimeout(session.id), 60_000);

    return { session };
  }

  submitGuess(
    socketId: string,
    rawGuess: string,
  ): {
    session?: GameSession;
    player?: Player;
    guess?: string;
    isCorrect?: boolean;
    revealedAnswer?: string;
    error?: string;
  } {
    const session = this.getSessionBySocket(socketId);
    if (!session) return { error: 'Session not found.' };

    if (session.status !== 'IN_PROGRESS') {
      return { error: 'No active round to guess in.' };
    }

    if (session.gameMasterId === socketId) {
      return { error: 'The Game Master cannot guess their own question.' };
    }

    const player = session.players.get(socketId);
    if (!player) return { error: 'Player not found in session.' };

    if (player.attemptsLeft <= 0) {
      return { error: 'You have used all 3 attempts for this round.' };
    }

    const guess = sanitizeText(rawGuess, 80);
    if (!guess) return { error: 'Guess cannot be empty.' };

    player.attemptsLeft -= 1;

    const isCorrect =
      guess.toLowerCase() === (session.answer ?? '').trim().toLowerCase();

    if (isCorrect) {
      const revealedAnswer = session.answer!;
      player.score += 10;
      this.endRoundAndRotateGM(session);
      return { session, player, guess, isCorrect: true, revealedAnswer };
    }

    return { session, player, guess, isCorrect: false };
  }

  handleTimeout(sessionId: string): { session?: GameSession; revealedAnswer?: string } {
    const session = this.sessions.get(sessionId);
    if (!session || session.status !== 'IN_PROGRESS') return {};

    const revealedAnswer = session.answer ?? '';
    this.endRoundAndRotateGM(session);
    return { session, revealedAnswer };
  }

  private endRoundAndRotateGM(session: GameSession): void {
    if (session.timer) {
      clearTimeout(session.timer);
      session.timer = null;
    }

    session.status = 'WAITING';
    session.question = null;
    session.answer = null;
    session.endsAt = null;

    // Rotate Game Master to the next connected player in join order
    if (session.playerOrder.length > 0) {
      const currentIndex = session.playerOrder.indexOf(session.gameMasterId);
      const nextIndex =
        currentIndex === -1 ? 0 : (currentIndex + 1) % session.playerOrder.length;
      session.gameMasterId = session.playerOrder[nextIndex];
    }
  }

  leaveSession(socketId: string): {
    session?: GameSession;
    departedPlayer?: Player;
    deleted?: boolean;
    gmChanged?: boolean;
    abortedRoundAnswer?: string;
  } {
    const sessionId = this.socketToSession.get(socketId);
    if (!sessionId) return {};

    this.socketToSession.delete(socketId);
    const session = this.sessions.get(sessionId);
    if (!session) return {};

    const departedPlayer = session.players.get(socketId);
    session.players.delete(socketId);
    session.playerOrder = session.playerOrder.filter((id) => id !== socketId);

    // Delete session immediately when all players have left
    if (session.players.size === 0) {
      if (session.timer) clearTimeout(session.timer);
      this.sessions.delete(sessionId);
      return { deleted: true, departedPlayer };
    }

    let gmChanged = false;
    let abortedRoundAnswer: string | undefined;

    // If the Game Master disconnected, assign a new one
    if (session.gameMasterId === socketId) {
      gmChanged = true;
      if (session.status === 'IN_PROGRESS') {
        abortedRoundAnswer = session.answer ?? '';
        this.endRoundAndRotateGM(session);
      } else {
        session.gameMasterId = session.playerOrder[0];
      }
    } else if (session.status === 'IN_PROGRESS' && session.players.size <= 2) {
      // If active player count drops below minimum threshold mid-round, end round cleanly
      abortedRoundAnswer = session.answer ?? '';
      this.endRoundAndRotateGM(session);
      gmChanged = true;
    }

    return {
      session,
      departedPlayer,
      deleted: false,
      gmChanged,
      abortedRoundAnswer,
    };
  }

  getSessionBySocket(socketId: string): GameSession | undefined {
    const sessionId = this.socketToSession.get(socketId);
    return sessionId ? this.sessions.get(sessionId) : undefined;
  }

  toPublicState(session: GameSession): PublicSessionState {
    return {
      sessionId: session.id,
      status: session.status,
      gameMasterId: session.gameMasterId,
      playerCount: session.players.size,
      players: session.playerOrder
        .map((id) => session.players.get(id))
        .filter((p): p is Player => Boolean(p))
        .map((p) => ({
          id: p.id,
          username: p.username,
          score: p.score,
          attemptsLeft: p.attemptsLeft,
          isGameMaster: p.id === session.gameMasterId,
        })),
      question: session.question,
      endsAt: session.endsAt,
    };
  }
}