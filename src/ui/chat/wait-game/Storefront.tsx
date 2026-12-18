import { cn } from '@/ui/cn';
import type { Store } from './store';

// Витрина строится из отдельных деталей, игрок выбирает обстановку и время суток.
function Planter({ x }: { x: number }) {
  return (
    <g transform={`translate(${x} 157)`}>
      <ellipse cy="22" rx="15" ry="3" className="fill-piece-black/20" />
      <path d="M-11 6H11L8 21H-8Z" className="fill-label-orange-fg" />
      <path d="M-12 6H12V10H-12Z" className="fill-piece-white" />
      <path d="M-1 6Q-22 -7-15 -12Q-6 -12-1 0Q-5 -20 0 -21Q9 -19 4 0Q9 -14 15 -10Q18 -1 4 6Z" className="fill-logo-green" />
      {[-10, 0, 10].map((n) => <circle key={n} cx={n} cy={n ? -6 : -13} r="4" className="fill-board-last-dark stroke-piece-white" />)}
    </g>
  );
}

function Bicycle() {
  return (
    <g transform="translate(249 165)" fill="none" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <ellipse cy="19" rx="34" ry="3" className="fill-piece-black/20" />
      <g className="stroke-piece-black">
        <circle cx="-18" cy="5" r="12" /><circle cx="18" cy="5" r="12" />
        <path d="M-13 -16h10M12 -10l-4-10h9" />
      </g>
      <path d="M-18 5L-7 -10H12L-1 5H-18M-9 -15L-1 5M12 -10L18 5" className="stroke-primary" />
      <path d="M15 -14h15l-2 9H17Z" className="fill-board-last-dark stroke-label-orange-fg" />
    </g>
  );
}

function Cat() {
  return (
    <g transform="translate(189 177)">
      <ellipse cy="6" rx="16" ry="3" className="fill-piece-black/30" />
      <path d="M5 1Q22 8 16-7" strokeWidth="4" strokeLinecap="round" className="fill-none stroke-board-last-dark" />
      <path d="M-8 5Q-10 -3 -5 -8L-9 -13L-10 -23L-4 -19H3L9 -23L8 -12L4 -8Q10 -1 8 5Z" className="fill-board-last-dark stroke-piece-black" />
      <path d="M-4 5L0 -6L4 5Z" className="fill-piece-white" />
      <path d="M-5 -14h2m5 0h2M-1 -11h1" className="stroke-piece-black stroke-2" strokeLinecap="round" />
    </g>
  );
}

export function Storefront({ store }: { store: Store }) {
  const { night, shown } = store;
  const has = (i: number) => shown.includes(i);
  return (
    <svg viewBox="0 0 320 200" data-storefront="" aria-hidden className={cn('w-full rounded-card motion-safe:transition-colors', night ? 'bg-header' : 'bg-board-dark')}>
      <circle cx="269" cy="35" r="18" className={night ? 'fill-piece-white' : 'fill-board-last-light'} />
      {night ? (
        <g>
          <circle cx="276" cy="29" r="15" className="fill-header" />
          {[41, 71, 115, 210, 240, 302].map((x) => <circle key={x} cx={x} cy={x % 45 + 5} r="1.5" className="fill-piece-white" />)}
        </g>
      ) : (
        <path d="M8 44Q8 34 20 34Q33 8 50 29Q76 24 77 44ZM223 56Q224 48 236 46Q247 31 259 44Q280 40 284 56Z" className="fill-piece-white/80" />
      )}
      <path d="M0 80H18V67H60V85H80V96H228V76H269V91H285V63H320V168H0Z" className="fill-primary/35" />
      {[12, 36, 273, 299].map((x, i) => (
        <g key={x} transform={`translate(${x} ${i % 2 ? 104 : 116})`}>
          <rect x="-3" y="0" width="6" height="54" className="fill-piece-black" />
          <ellipse rx="22" ry="38" className={i % 2 ? 'fill-logo-green' : 'fill-label-green-fg'}/>
          <path d="M0 33V-9M0 10L-10 0M0 17L10 7" strokeLinecap="round" className="fill-none stroke-piece-black/30 stroke-2" />
        </g>
      ))}
      <path d="M0 157H320V200H0Z" className={night ? 'fill-primary/50' : 'fill-board-light'} />
      <path d="M0 184H320M30 157L5 200M83 157L68 200M142 157V200M208 157L224 200M270 157L308 200" className="stroke-piece-black/10" />
      <ellipse cx="160" cy="169" rx="132" ry="12" className="fill-piece-black/20" />
      <rect x="52" y="49" width="216" height="119" rx="4" className="fill-piece-white" />
      <rect x="52" y="141" width="216" height="27" className="fill-primary" />
      <path d="M63 88H257V147H63Z" className="fill-header" />
      <rect x="68" y="94" width="184" height="48" className={night ? 'fill-board-last-light' : 'fill-board-light'} />
      {[75, 195].map((x) => (
        <g key={x} transform={`translate(${x} 97)`}>
          {[0, 16, 32].map((y) => (
            <g key={y} transform={`translate(0 ${y})`}>
              <rect width="51" height="3" y="11" className="fill-primary" />
              {[2, 12, 22, 32, 42].map((n) => (
                <rect key={n} x={n} width="7" y={n % 3} height={11 - n % 3} rx="1.5"
                  className={['fill-logo-green', 'fill-label-purple-fg', 'fill-board-last-dark', 'fill-primary'][(n / 10 + y / 16) % 4 | 0]} />
              ))}
            </g>
          ))}
          <path d="M5 0H22L9 45H-4Z" className="fill-piece-white/40" />
        </g>
      ))}
      <rect x="132" y="88" width="56" height="80" className="fill-header" />
      <rect x="138" y="94" width="44" height="67" className={night ? 'fill-board-last-light' : 'fill-board-dark'} />
      <path d="M147 94H166L145 161H138V133Z" className="fill-piece-white/30" />
      <path d="M175 124v12" strokeWidth="4" strokeLinecap="round" className="stroke-header" />
      <path d="M128 163H192L197 172H123Z" className="fill-board-light stroke-header" />
      <rect x="45" y="42" width="230" height="17" rx="4" className="fill-header" />
      <circle cx="160" cy="40" r="22" className="fill-piece-white stroke-header stroke-2" />
      <path d="M148 35H172L169 48H151Z" className="fill-primary" />
      <path d="M154 36L159 29M166 36L161 29M157 40v4m6-4v4" strokeLinecap="round" className="stroke-header stroke-2" />
      {has(1) ? Array.from({ length: 11 }, (_, i) => (
        <path key={i} d={`M${50 + i * 20} 61h20L${39 + (i + 1) * 22} 82v3a11 10 0 0 1-22 0v-3Z`}
          className={i % 2 ? 'fill-piece-white' : 'fill-nav-active'} />
      )) : <path d="M50 61h220l9 21H41Z" className="fill-logo-teal" />}
      {has(3) && (
        <g>
          <path d="M0 14Q160 93 320 14" className="fill-none stroke-piece-black" />
          {Array.from({ length: 14 }, (_, i) => {
            const t = (i + 0.5) / 14;
            return <circle key={i} cx={320 * t} cy={18 + 158 * t * (1 - t)} r="4" strokeWidth="5" className="fill-piece-white stroke-board-last-dark/50" />;
          })}
        </g>
      )}
      {has(0) && <><Planter x={44} /><Planter x={273} /></>}
      {has(2) && (
        <g transform="translate(62 143)">
          <path d="M5 11V35M52 11V35" strokeWidth="5" className="stroke-header" />
          {[0, 1, 2].map((i) => (
            <g key={i} transform={`translate(${i * 19} 0)`}>
              <path d="M0 3H19V22H0Z" className="fill-label-orange-fg stroke-header" />
              {[4, 10, 15].map((x) => <circle key={x} cx={x} cy={x === 10 ? 0 : 4} r="5"
                className={['fill-board-last-dark', 'fill-logo-green', 'fill-logo-sky'][i]} />)}
              <path d="M1 9h17v4H1Zm0 7h17v4H1Z" className="fill-board-last-dark" />
            </g>
          ))}
        </g>
      )}
      {has(4) && <Bicycle />}
      {has(5) && <Cat />}
    </svg>
  );
}
