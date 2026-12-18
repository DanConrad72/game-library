// Runs DS4Windows for Epic games from the main app, using the same game tracker as play time.
//
// Play starts DS4Windows and the game at the same time (nothing waits on DS4Windows), follows the
// start on screen, asks Epic again if the game doesn't appear (the Epic launcher drops launch requests
// while it updates itself), and closes DS4Windows when the last game that needed it ends.
// No Electron imports here, so the logic can be tested on its own.

export interface Ds4Timing {
  /** How often to check whether the game has started */
  pollMs: number
  /** Ask Epic to launch again after this long without the game */
  retryAfterMs: number
  /** Give up (and close DS4Windows) after this long without the game */
  giveUpAfterMs: number
  /** After a game ends, wait this long before closing DS4Windows (some games restart themselves) */
  endGraceMs: number
}

export const DS4_TIMING: Ds4Timing = { pollMs: 3000, retryAfterMs: 60_000, giveUpAfterMs: 10 * 60_000, endGraceMs: 15_000 }

export interface Ds4Env {
  isDs4Running(): Promise<boolean>
  startDs4(): void
  stopDs4(): Promise<void>
  isGameRunning(id: string): boolean
  notice(text: string, kind?: 'ok' | 'error'): void
  /** Saves the games DS4Windows is on for, so a restart of Game Library can still close it. */
  saveGames(ids: string[]): void
}

export interface Ds4Game {
  id: string
  title: string
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export class Ds4Sessions {
  /** Games DS4Windows was started for. Empty: Game Library didn't start it, so it leaves it alone. */
  private games = new Set<string>()
  /** Bumped on every Play, so an older start-watcher stops when the same game is started again. */
  private tokens = new Map<string, number>()

  constructor(
    private env: Ds4Env,
    private timing: Ds4Timing = DS4_TIMING
  ) {}

  /** The games DS4Windows is currently on for. */
  get activeGames(): string[] {
    return [...this.games]
  }

  /**
   * Starts DS4Windows (unless it's already on) and the game together, then follows the start.
   * `adopt`: it's already on because Game Library turned it on (e.g. its Controllers page), so it's this game's now.
   * Returns whether Game Library turns it off when the game ends.
   */
  async play(game: Ds4Game, openGame: () => Promise<void>, adopt = false): Promise<boolean> {
    let startedDs4 = false
    if (!(await this.env.isDs4Running())) {
      this.env.startDs4()
      this.add(game.id)
      startedDs4 = true
    } else if (adopt) {
      this.add(game.id)
      startedDs4 = true
    } else if (this.games.size) {
      this.add(game.id) // Game Library turned DS4Windows on for another game: keep it on for this one too
    } // else: you opened DS4Windows yourself, so Game Library leaves it alone
    await openGame()
    const token = (this.tokens.get(game.id) ?? 0) + 1
    this.tokens.set(game.id, token)
    void this.followStart(game, openGame, token)
    return startedDs4
  }

  /** Call when a game stops running. Closes DS4Windows once no game that needed it is running. */
  async gameEnded(id: string): Promise<void> {
    if (!this.games.has(id)) return
    await sleep(this.timing.endGraceMs)
    if (!this.games.has(id) || this.env.isGameRunning(id)) return
    this.remove(id)
    if (!this.games.size) await this.env.stopDs4()
  }

  /** On startup: picks up games from an earlier run; closes DS4Windows if none of them is running. */
  async resume(ids: string[]): Promise<void> {
    if (!ids.length) return
    const running = ids.filter((id) => this.env.isGameRunning(id))
    this.games = new Set(running)
    this.env.saveGames(running)
    if (!running.length && (await this.env.isDs4Running())) await this.env.stopDs4()
  }

  private async followStart(game: Ds4Game, openGame: () => Promise<void>, token: number): Promise<void> {
    const startedAt = Date.now()
    let askedAgain = false
    while (this.tokens.get(game.id) === token) {
      if (this.env.isGameRunning(game.id)) return
      const waited = Date.now() - startedAt
      if (waited >= this.timing.giveUpAfterMs) {
        const closeDs4 = this.games.has(game.id) && this.games.size === 1
        this.remove(game.id)
        if (closeDs4) await this.env.stopDs4()
        this.env.notice(
          `${game.title} didn't start.${closeDs4 ? ' DS4Windows was closed.' : ''} Check the Epic Games launcher, then press Play again.`,
          'error'
        )
        return
      }
      if (!askedAgain && waited >= this.timing.retryAfterMs) {
        askedAgain = true
        this.env.notice(`Still waiting for ${game.title}… asking Epic Games again (it may have been updating).`)
        await openGame().catch(() => undefined)
      }
      await sleep(this.timing.pollMs)
    }
  }

  private add(id: string): void {
    this.games.add(id)
    this.env.saveGames([...this.games])
  }

  private remove(id: string): void {
    this.games.delete(id)
    this.env.saveGames([...this.games])
  }
}
