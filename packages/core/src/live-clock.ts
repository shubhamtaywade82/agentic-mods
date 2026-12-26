// The clock of a live pane: a repeating timer that is there only while something runs. A mod calls
// `start` whenever work begins. It passes its engine's `every`, spelled out in the mod so that
// `claude plugin validate` sees the call:
//
//   clock.start((fn) => $.clock.every(1000, fn), () => tick($))
//
// `tick` redraws and answers whether anything still runs. The first `false` ends the timer.

type Cancelable = { cancel(): void }

export type LiveClock = {
  start(every: (fn: () => void) => Cancelable, tick: () => boolean | Promise<boolean>): void
  stop(): void
}

export function liveClock(): LiveClock {
  let timer: Cancelable | undefined
  // Set by every start, so work that begins while a tick is finding none does not lose its clock.
  let isRenewed = false
  let isTicking = false

  const stop = (): void => {
    timer?.cancel()
    timer = undefined
  }

  const run = async (tick: () => boolean | Promise<boolean>): Promise<void> => {
    if (isTicking) return // a slow tick is still answering
    isTicking = true
    isRenewed = false
    try {
      const isLive = await tick()
      if (!isLive && !isRenewed) stop()
    } finally {
      isTicking = false
    }
  }

  return {
    stop,
    start(every, tick) {
      isRenewed = true
      // A tick that fails is one missed redraw; the next second tries again.
      timer ??= every(() => void run(tick).catch(() => undefined))
    },
  }
}
