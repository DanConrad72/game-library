import { memo } from 'react'
import type { Game } from '../../../shared/types'
import Cover from './Cover'

const STORE_LABEL = { steam: 'Steam', epic: 'Epic', custom: 'Mine' }

interface Props {
  game: Game
  onOpen: (id: string) => void
  onFocusGame?: (id: string) => void
  first?: boolean
  running?: boolean
}

function GameCard({ game, onOpen, onFocusGame, first, running }: Props): JSX.Element {
  return (
    <button
      className={`card ${game.installed ? '' : 'card-uninstalled'}`}
      onClick={() => onOpen(game.id)}
      onFocus={() => onFocusGame?.(game.id)}
      data-nav-start={first ? '' : undefined}
      title={game.title}
    >
      <div className="card-art">
        <Cover covers={game.covers} title={game.title} />
        <div className="card-badges">
          <span className={`badge badge-${game.store}`}>{STORE_LABEL[game.store]}</span>
          {game.favorite && <span className="badge badge-fav">★</span>}
        </div>
        {!game.installed && <span className="card-state">Not installed</span>}
        {running && <span className="card-state card-live">● Playing</span>}
      </div>
      <div className="card-title">{game.title}</div>
    </button>
  )
}

export default memo(GameCard)
