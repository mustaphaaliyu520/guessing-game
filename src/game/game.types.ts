export type GameStatus = 'WAITING' | 'IN_PROGRESS';

export interface Player {
  id: string; // socket.id
  username: string;
  score: number;
  attemptsLeft: number;
}

export interface GameSession {
  id: string;
  gameMasterId: string;
  status: GameStatus;
  players: Map<string, Player>;
  playerOrder: string[]; // Preserves join order for deterministic Game Master rotation
  question: string | null;
  answer: string | null;
  timer: NodeJS.Timeout | null;
  endsAt: number | null;
}

export interface PublicPlayer {
  id: string;
  username: string;
  score: number;
  attemptsLeft: number;
  isGameMaster: boolean;
}

export interface PublicSessionState {
  sessionId: string;
  status: GameStatus;
  gameMasterId: string;
  playerCount: number;
  players: PublicPlayer[];
  question: string | null;
  endsAt: number | null;
}

export function sanitizeText(input: unknown, maxLength = 120): string {
  if (typeof input !== 'string') return '';
  return input.trim().replace(/\s+/g, ' ').slice(0, maxLength);
}