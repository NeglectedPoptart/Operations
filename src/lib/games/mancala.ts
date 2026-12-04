// Mancala (Kalah rules): six pits a side, four stones in each, a store at each end. Pure game logic - no screen here.
//
// Board: 14 numbers. 0-5 are the first player's pits (left to right along the bottom), 6 is their store (right end),
// 7-12 are the second player's pits (right to left along the top), 13 is their store (left end). Stones are sown
// counter-clockwise, skipping the opponent's store.
//   - The last stone in your own store = another turn.
//   - The last stone in an empty pit of yours, with stones in the pit across = you capture both piles into your store.
//   - When one side has no stones left, the other player keeps what is on their side and the game is over.

export type Player = 0 | 1;

export const storeOf = (p: Player): number => (p === 0 ? 6 : 13);
export const other = (p: Player): Player => (p === 0 ? 1 : 0);
export const newBoard = (): number[] => [4, 4, 4, 4, 4, 4, 0, 4, 4, 4, 4, 4, 4, 0];

const ownPits = (p: Player): number[] => (p === 0 ? [0, 1, 2, 3, 4, 5] : [7, 8, 9, 10, 11, 12]);

export function legalMoves(board: number[], p: Player): number[] {
  return ownPits(p).filter((i) => board[i] > 0);
}

export interface MoveStep {
  board: number[];
  // The pit that just changed (the stone that was dropped, or the store that was filled).
  at: number;
  kind: "lift" | "drop" | "capture" | "sweep";
}

export interface MoveResult {
  board: number[];
  steps: MoveStep[];
  next: Player;
  extraTurn: boolean;
  // Stones taken from the pit across (not counting your own landing stone), 0 if no capture.
  captured: number;
  over: boolean;
}

// Plays one pit. record=false skips building the animation steps (used by the computer's search).
export function playMove(start: number[], pit: number, p: Player, record = true): MoveResult {
  const b = start.slice();
  const steps: MoveStep[] = [];
  const snap = (at: number, kind: MoveStep["kind"]) => {
    if (record) steps.push({ board: b.slice(), at, kind });
  };
  const myStore = storeOf(p);
  const theirStore = storeOf(other(p));

  let stones = b[pit];
  b[pit] = 0;
  snap(pit, "lift");
  let at = pit;
  while (stones > 0) {
    at = (at + 1) % 14;
    if (at === theirStore) continue;
    b[at]++;
    stones--;
    snap(at, "drop");
  }

  let captured = 0;
  const onMySide = p === 0 ? at >= 0 && at <= 5 : at >= 7 && at <= 12;
  if (onMySide && b[at] === 1 && b[12 - at] > 0) {
    captured = b[12 - at];
    b[myStore] += captured + 1;
    b[12 - at] = 0;
    b[at] = 0;
    snap(myStore, "capture");
  }
  const extraTurn = at === myStore;

  let over = false;
  const side0 = b[0] + b[1] + b[2] + b[3] + b[4] + b[5];
  const side1 = b[7] + b[8] + b[9] + b[10] + b[11] + b[12];
  if (side0 === 0 || side1 === 0) {
    over = true;
    b[6] += side0;
    b[13] += side1;
    for (let i = 0; i < 6; i++) b[i] = 0;
    for (let i = 7; i < 13; i++) b[i] = 0;
    snap(side0 > 0 ? 6 : 13, "sweep");
  }

  return { board: b, steps, next: over ? p : extraTurn ? p : other(p), extraTurn, captured, over };
}

export function winner(board: number[]): Player | "tie" {
  return board[6] === board[13] ? "tie" : board[6] > board[13] ? 0 : 1;
}

function search(b: number[], p: Player, depth: number, alpha: number, beta: number, me: Player, over: boolean): number {
  if (over || depth === 0) return b[storeOf(me)] - b[storeOf(other(me))];
  // Pits nearest the store first - the best moves usually are, which lets the search skip more.
  const moves = legalMoves(b, p).sort((x, y) => y - x);
  if (moves.length === 0) return b[storeOf(me)] - b[storeOf(other(me))];
  if (p === me) {
    let best = -Infinity;
    for (const m of moves) {
      const r = playMove(b, m, p, false);
      best = Math.max(best, search(r.board, r.next, depth - 1, alpha, beta, me, r.over));
      alpha = Math.max(alpha, best);
      if (alpha >= beta) break;
    }
    return best;
  }
  let best = Infinity;
  for (const m of moves) {
    const r = playMove(b, m, p, false);
    best = Math.min(best, search(r.board, r.next, depth - 1, alpha, beta, me, r.over));
    beta = Math.min(beta, best);
    if (alpha >= beta) break;
  }
  return best;
}

export type Level = "easy" | "medium" | "hard";
const DEPTH: Record<Level, number> = { easy: 1, medium: 5, hard: 9 };

// The computer's pick. Easy looks one move ahead and often just plays something; Hard looks about nine moves ahead.
export function chooseMove(board: number[], p: Player, level: Level): number {
  const moves = legalMoves(board, p);
  if (moves.length === 0) return -1;
  if (level === "easy" && Math.random() < 0.35) return moves[Math.floor(Math.random() * moves.length)];
  let bestMove = moves[0];
  let bestScore = -Infinity;
  for (const m of moves.slice().sort((x, y) => y - x)) {
    const r = playMove(board, m, p, false);
    const score = search(r.board, r.next, DEPTH[level] - 1, -Infinity, Infinity, p, r.over);
    // A little noise on Easy and Medium so the computer doesn't always play the same game.
    const jitter = level === "hard" ? 0 : Math.random() * (level === "easy" ? 2 : 0.4);
    if (score + jitter > bestScore) {
      bestScore = score + jitter;
      bestMove = m;
    }
  }
  return bestMove;
}
