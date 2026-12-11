import {
  ConnectedSocket,
  MessageBody,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { GameService } from './game.service';

@WebSocketGateway({ cors: { origin: '*' } })
export class GameGateway implements OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  constructor(private readonly gameService: GameService) {}

  handleDisconnect(client: Socket): void {
    this.processLeave(client);
  }

  @SubscribeMessage('create_session')
  handleCreateSession(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { username?: string },
  ) {
    const { session, error } = this.gameService.createSession(
      client.id,
      payload?.username ?? '',
    );

    if (error || !session) {
      return { ok: false, error };
    }

    client.join(session.id);
    const state = this.gameService.toPublicState(session);

    client.emit('chat_message', {
      type: 'system',
      text: `Session ${session.id} created. Share the code and wait for at least 2 more players to join.`,
      timestamp: Date.now(),
    });

    this.server.to(session.id).emit('session_state', state);
    return { ok: true, state };
  }

  @SubscribeMessage('join_session')
  handleJoinSession(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { sessionId?: string; username?: string },
  ) {
    const { session, player, error } = this.gameService.joinSession(
      client.id,
      payload?.sessionId ?? '',
      payload?.username ?? '',
    );

    if (error || !session || !player) {
      return { ok: false, error };
    }

    client.join(session.id);
    const state = this.gameService.toPublicState(session);

    this.server.to(session.id).emit('chat_message', {
      type: 'system',
      text: `${player.username} joined the session (${state.playerCount} connected).`,
      timestamp: Date.now(),
    });

    this.server.to(session.id).emit('session_state', state);
    return { ok: true, state };
  }

  @SubscribeMessage('start_game')
  handleStartGame(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { question?: string; answer?: string },
  ) {
    const { session, error } = this.gameService.startGame(
      client.id,
      payload?.question ?? '',
      payload?.answer ?? '',
      (expiredSessionId) => this.handleRoundTimeout(expiredSessionId),
    );

    if (error || !session) {
      return { ok: false, error };
    }

    const state = this.gameService.toPublicState(session);

    this.server.to(session.id).emit('round_started', {
      question: session.question,
      endsAt: session.endsAt,
    });

    this.server.to(session.id).emit('chat_message', {
      type: 'question',
      sender: 'Game Master',
      text: `QUESTION: ${session.question} (60s | 3 attempts per player)`,
      timestamp: Date.now(),
    });

    this.server.to(session.id).emit('session_state', state);
    return { ok: true };
  }

  @SubscribeMessage('submit_guess')
  handleSubmitGuess(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { guess?: string },
  ) {
    const result = this.gameService.submitGuess(
      client.id,
      payload?.guess ?? '',
    );

    if (result.error || !result.session || !result.player) {
      return { ok: false, error: result.error };
    }

    const { session, player, guess, isCorrect, revealedAnswer } = result;

    // Broadcast guess into the chat stream
    this.server.to(session.id).emit('chat_message', {
      type: 'guess',
      senderId: player.id,
      sender: player.username,
      text: guess,
      attemptsLeft: player.attemptsLeft,
      isCorrect,
      timestamp: Date.now(),
    });

    if (isCorrect) {
      const nextGM = session.players.get(session.gameMasterId);

      // Personalized announcement for winner vs other players
      client.emit('round_ended', {
        reason: 'winner',
        isWinner: true,
        winnerName: player.username,
        answer: revealedAnswer,
        bannerText: `You have won! (+10 pts) — Answer: "${revealedAnswer}"`,
      });

      client.to(session.id).emit('round_ended', {
        reason: 'winner',
        isWinner: false,
        winnerName: player.username,
        answer: revealedAnswer,
        bannerText: `${player.username} won the round! (+10 pts) — Answer: "${revealedAnswer}"`,
      });

      this.server.to(session.id).emit('chat_message', {
        type: 'winner',
        text: `🏆 ${player.username} guessed the right answer ("${revealedAnswer}") and earned 10 points! Next Game Master: ${nextGM?.username ?? 'Unknown'}.`,
        timestamp: Date.now(),
      });
    }

    this.server
      .to(session.id)
      .emit('session_state', this.gameService.toPublicState(session));

    return { ok: true, attemptsLeft: player.attemptsLeft };
  }

  @SubscribeMessage('leave_session')
  handleLeaveSession(@ConnectedSocket() client: Socket) {
    this.processLeave(client);
    return { ok: true };
  }

  private handleRoundTimeout(sessionId: string): void {
    const { session, revealedAnswer } =
      this.gameService.handleTimeout(sessionId);
    if (!session) return;

    const nextGM = session.players.get(session.gameMasterId);

    this.server.to(session.id).emit('round_ended', {
      reason: 'timeout',
      isWinner: false,
      winnerName: null,
      answer: revealedAnswer,
      bannerText: `Time expired! No winner. Answer: "${revealedAnswer}"`,
    });

    this.server.to(session.id).emit('chat_message', {
      type: 'timeout',
      text: `⏱️ Time's up! No winner and no points awarded. The answer was "${revealedAnswer}". Next Game Master: ${nextGM?.username ?? 'Unknown'}.`,
      timestamp: Date.now(),
    });

    this.server
      .to(session.id)
      .emit('session_state', this.gameService.toPublicState(session));
  }

  private processLeave(client: Socket): void {
    const session = this.gameService.getSessionBySocket(client.id);
    const sessionId = session?.id;

    const {
      session: updatedSession,
      departedPlayer,
      deleted,
      gmChanged,
      abortedRoundAnswer,
    } = this.gameService.leaveSession(client.id);

    if (sessionId) {
      client.leave(sessionId);
    }

    if (!deleted && updatedSession && departedPlayer && sessionId) {
      const state = this.gameService.toPublicState(updatedSession);
      const currentGM = updatedSession.players.get(
        updatedSession.gameMasterId,
      );

      this.server.to(sessionId).emit('chat_message', {
        type: 'system',
        text: `${departedPlayer.username} left the session (${state.playerCount} remaining).`,
        timestamp: Date.now(),
      });

      if (abortedRoundAnswer !== undefined) {
        this.server.to(sessionId).emit('round_ended', {
          reason: 'aborted',
          isWinner: false,
          winnerName: null,
          answer: abortedRoundAnswer,
          bannerText: `Round ended early. Answer: "${abortedRoundAnswer}"`,
        });
      }

      if (gmChanged && currentGM) {
        this.server.to(sessionId).emit('chat_message', {
          type: 'system',
          text: `${currentGM.username} is now the Game Master.`,
          timestamp: Date.now(),
        });
      }

      this.server.to(sessionId).emit('session_state', state);
    }
  }
}