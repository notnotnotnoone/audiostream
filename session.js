// Which screen the page shows. No page access here, so it is easy to test.
const GIVE_UP_AFTER = 15; // seconds

const moves = {
  ready: { listen: 'connecting' },
  connecting: { ok: 'playing', stop: 'ready' },
  playing: { dropped: 'retrying', replaced: 'replaced', stop: 'ready' },
  retrying: { ok: 'playing', replaced: 'replaced', stop: 'ready' },
  lost: { listen: 'connecting', ok: 'playing', stop: 'ready' }, // still trying quietly
  replaced: { listen: 'connecting' },
  nocode: {},
  oldpc: {},
};

export function nextState(state, event) {
  if (event.type === 'tick') {
    return event.seconds >= GIVE_UP_AFTER && (state === 'connecting' || state === 'retrying') ? 'lost' : state;
  }
  return moves[state][event.type] ?? state;
}
