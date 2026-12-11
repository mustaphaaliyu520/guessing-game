const socket = io();

let currentState = null;
let countdownInterval = null;

// DOM Elements
const lobbyView = document.getElementById('lobby-view');
const gameView = document.getElementById('game-view');
const lobbyError = document.getElementById('lobby-error');
const usernameInput = document.getElementById('username-input');
const sessionCodeInput = document.getElementById('session-code-input');
const createBtn = document.getElementById('create-btn');
const joinBtn = document.getElementById('join-btn');

const displaySessionCode = document.getElementById('display-session-code');
const copyCodeBtn = document.getElementById('copy-code-btn');
const playerCountBadge = document.getElementById('player-count-badge');
const playersList = document.getElementById('players-list');
const leaveBtn = document.getElementById('leave-btn');

const statusIndicator = document.getElementById('status-indicator');
const timerDisplay = document.getElementById('timer-display');
const pinnedBanner = document.getElementById('pinned-banner');
const chatFeed = document.getElementById('chat-feed');

const gmForm = document.getElementById('gm-form');
const gmRequirementHint = document.getElementById('gm-requirement-hint');
const questionInput = document.getElementById('question-input');
const answerInput = document.getElementById('answer-input');
const startGameBtn = document.getElementById('start-game-btn');

const guessForm = document.getElementById('guess-form');
const attemptsBadge = document.getElementById('attempts-badge');
const guessInput = document.getElementById('guess-input');
const sendGuessBtn = document.getElementById('send-guess-btn');
const passiveFooter = document.getElementById('passive-footer');

function showLobbyError(msg) {
  lobbyError.textContent = msg;
  lobbyError.classList.remove('hidden');
}

function enterGameView(state) {
  lobbyError.classList.add('hidden');
  lobbyView.classList.add('hidden');
  gameView.classList.remove('hidden');
  renderState(state);
}

// Create Session
createBtn.addEventListener('click', () => {
  const username = usernameInput.value.trim();
  if (!username) return showLobbyError('Please enter your display name.');

  socket.emit('create_session', { username }, (res) => {
    if (!res.ok) return showLobbyError(res.error);
    enterGameView(res.state);
  });
});

// Join Session
joinBtn.addEventListener('click', () => {
  const username = usernameInput.value.trim();
  const sessionId = sessionCodeInput.value.trim().toUpperCase();
  if (!username || !sessionId) {
    return showLobbyError('Enter both your display name and a 6-character session code.');
  }

  socket.emit('join_session', { username, sessionId }, (res) => {
    if (!res.ok) return showLobbyError(res.error);
    enterGameView(res.state);
  });
});

// Copy Session Code
copyCodeBtn.addEventListener('click', () => {
  if (!currentState) return;
  navigator.clipboard.writeText(currentState.sessionId);
  copyCodeBtn.textContent = 'Copied!';
  setTimeout(() => (copyCodeBtn.textContent = 'Copy'), 1500);
});

// Leave Session
leaveBtn.addEventListener('click', () => {
  socket.emit('leave_session', {}, () => {
    clearInterval(countdownInterval);
    currentState = null;
    chatFeed.innerHTML = '';
    pinnedBanner.classList.add('hidden');
    gameView.classList.add('hidden');
    lobbyView.classList.remove('hidden');
  });
});

// Start Game (Game Master)
gmForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const question = questionInput.value.trim();
  const answer = answerInput.value.trim();

  socket.emit('start_game', { question, answer }, (res) => {
    if (!res.ok) {
      appendMessage({ type: 'system', text: `⚠️ ${res.error}` });
      return;
    }
    questionInput.value = '';
    answerInput.value = '';
  });
});

// Submit Guess (Players)
guessForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const guess = guessInput.value.trim();
  if (!guess) return;

  socket.emit('submit_guess', { guess }, (res) => {
    if (!res.ok) {
      appendMessage({ type: 'system', text: `⚠️ ${res.error}` });
      return;
    }
    guessInput.value = '';
  });
});

// Socket Listeners
socket.on('session_state', (state) => {
  renderState(state);
});

socket.on('round_started', ({ question, endsAt }) => {
  pinnedBanner.className = 'pinned-banner';
  pinnedBanner.textContent = `❓ QUESTION: ${question}`;
  pinnedBanner.classList.remove('hidden');
  startCountdown(endsAt);
});

socket.on('round_ended', ({ reason, isWinner, bannerText }) => {
  clearInterval(countdownInterval);
  timerDisplay.classList.add('hidden');
  pinnedBanner.className = `pinned-banner ${isWinner ? 'winner' : reason === 'timeout' ? 'timeout' : ''}`;
  pinnedBanner.textContent = bannerText;
  pinnedBanner.classList.remove('hidden');
});

socket.on('chat_message', (msg) => {
  appendMessage(msg);
});

function startCountdown(endsAt) {
  clearInterval(countdownInterval);
  timerDisplay.classList.remove('hidden');

  const tick = () => {
    const remaining = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
    timerDisplay.textContent = `${remaining}s`;
    if (remaining <= 0) clearInterval(countdownInterval);
  };

  tick();
  countdownInterval = setInterval(tick, 250);
}

function renderState(state) {
  currentState = state;
  const me = state.players.find((p) => p.id === socket.id);
  const isGM = state.gameMasterId === socket.id;
  const isPlaying = state.status === 'IN_PROGRESS';

  displaySessionCode.textContent = state.sessionId;
  playerCountBadge.textContent = `${state.playerCount} Player${state.playerCount === 1 ? '' : 's'}`;

  // Render Sidebar Players & Scores
  playersList.innerHTML = '';
  state.players.forEach((p) => {
    const li = document.createElement('li');
    li.className = 'player-item';
    li.innerHTML = `
      <div class="player-meta">
        <span>${escapeHtml(p.username)} ${p.id === socket.id ? '(You)' : ''}</span>
        ${p.isGameMaster ? '<span class="player-role">👑 Game Master</span>' : ''}
      </div>
      <span class="player-score">${p.score} pts</span>
    `;
    playersList.appendChild(li);
  });

  // Top Status Pill
  if (isPlaying) {
    statusIndicator.textContent = 'Round In Progress (Join Locked)';
    statusIndicator.className = 'status-pill active';
  } else {
    statusIndicator.textContent = 'Waiting for Next Round';
    statusIndicator.className = 'status-pill waiting';
    timerDisplay.classList.add('hidden');
  }

  // Bottom Input Area Visibility
  gmForm.classList.add('hidden');
  guessForm.classList.add('hidden');
  passiveFooter.classList.add('hidden');

  if (!isPlaying && isGM) {
    gmForm.classList.remove('hidden');
    const canStart = state.playerCount > 2;
    startGameBtn.disabled = !canStart;
    gmRequirementHint.textContent = canStart
      ? 'Ready to start!'
      : `Need ${3 - state.playerCount} more player(s) (min 3 required)`;
  } else if (isPlaying && !isGM && me) {
    guessForm.classList.remove('hidden');
    attemptsBadge.textContent = `${me.attemptsLeft} attempt${me.attemptsLeft === 1 ? '' : 's'} left`;
    const exhausted = me.attemptsLeft <= 0;
    guessInput.disabled = exhausted;
    sendGuessBtn.disabled = exhausted;
    guessInput.placeholder = exhausted
      ? 'No attempts remaining for this round'
      : 'Type your guess and press Enter...';
  } else if (isPlaying && isGM) {
    passiveFooter.classList.remove('hidden');
    passiveFooter.textContent = 'You are the Game Master for this round. Watch the players guess!';
  } else {
    passiveFooter.classList.remove('hidden');
    const gm = state.players.find((p) => p.isGameMaster);
    passiveFooter.textContent = `Waiting for ${gm ? gm.username : 'the Game Master'} to create a question and start...`;
  }
}

function appendMessage(msg) {
  const div = document.createElement('div');

  if (msg.type === 'guess') {
    const isSelf = msg.senderId === socket.id;
    div.className = `msg msg-guess ${isSelf ? 'self' : ''}`;
    div.innerHTML = `
      <div class="msg-sender">${escapeHtml(msg.sender)} (${msg.attemptsLeft} left)</div>
      <div>${escapeHtml(msg.text)}</div>
    `;
  } else {
    div.className = `msg msg-${msg.type || 'system'}`;
    div.textContent = msg.text;
  }

  chatFeed.appendChild(div);
  chatFeed.scrollTop = chatFeed.scrollHeight;
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}