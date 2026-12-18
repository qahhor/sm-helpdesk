import { Apple, Box, Forklift, Milk, Package, Sparkles } from 'lucide-react';

type Cover = 'sort' | 'chess' | 'delivery' | 'memory' | 'maze' | 'numbers';

function Art({ game }: { game: Cover }) {
  switch (game) {
    case 'sort':
      return (
        <>
          <rect width="160" height="72" className="fill-logo-green/70" />
          <path d="M0 52H160V72H0Z" className="fill-piece-black/20" />
          {[Milk, Apple, Package].map((Icon, i) => (
            <g key={i} transform={`translate(${19 + i * 42} ${i === 1 ? 6 : 16})`}>
              <Icon x="4" width="30" height="34" className="fill-piece-white text-piece-black" />
              <path d="M0 22H38L34 43H4Z" className="fill-board-last-dark stroke-piece-black" strokeWidth="2" />
              <path d="M12 30H26" className="stroke-piece-white" strokeWidth="4" strokeLinecap="round" />
            </g>
          ))}
        </>
      );
    case 'chess':
      return (
        <>
          <g transform="rotate(-12 80 36)" className="fill-piece-white/15">
            {Array.from({ length: 24 }, (_, i) => <rect key={i} x={Math.floor(i / 4) * 40 - 32 + (i % 2) * 20} y={(i % 4) * 20 - 3} width="20" height="20" />)}
          </g>
          <path d="M47 60H92L89 54Q77 48 86 39Q104 13 69 12L62 7L60 20L45 33L51 41L70 32Q66 42 55 48Z" strokeWidth="2" strokeLinejoin="round" className="fill-piece-white stroke-piece-black" />
          <circle cx="65" cy="24" r="2" className="fill-piece-black" />
          <path d="M51 54H87" className="stroke-piece-black" strokeWidth="2" />
          <path d="M92 60H119V54L114 50L112 40A9 9 0 1 0 99 40L97 50L92 54Z" className="fill-board-last-dark stroke-piece-black" strokeWidth="2" />
          <Sparkles x="100" y="8" width="16" height="16" className="text-board-last-light" />
        </>
      );
    case 'delivery':
      return (
        <>
          <rect width="160" height="72" className="fill-logo-sky" />
          <circle cx="122" cy="21" r="13" className="fill-board-last-light" />
          <path d="M0 26Q48 35 66 51Q118 19 160 32V72H0Z" className="fill-logo-green" />
          <path d="M0 49H160V72H0Z" className="fill-piece-black" />
          <path d="M0 64H160" strokeDasharray="12 10" className="stroke-piece-white" strokeWidth="2" />
          <path d="M20 24H35M12 33H31M20 42H30" strokeWidth="3" strokeLinecap="round" className="stroke-piece-white" />
          <g strokeWidth="2" className="stroke-piece-black">
            <rect x="39" y="13" width="52" height="37" rx="4" className="fill-board-last-dark" />
            <path d="M92 23H107L119 38V50H92Z" className="fill-piece-white" />
            <path d="M97 27H105L113 38H97Z" className="fill-logo-sky" />
            {[53, 103].map((x) => <circle key={x} cx={x} cy="51" r="6" strokeWidth="5" className="fill-piece-white" />)}
          </g>
          <Box x="53" y="19" className="text-piece-black" />
        </>
      );
    case 'memory':
      return (
        <>
          <rect width="160" height="72" className="fill-primary" />
          {[-1, 0, 1].map((i) => (
            <g key={i} transform={`translate(${80 + i * 36} ${i ? 38 : 33}) rotate(${i * 14})`}>
              <rect x="-17" y="-23" width="34" height="46" rx="5" className={i ? 'fill-piece-white' : 'fill-header stroke-piece-white'} strokeWidth="2" />
              {i ? <Apple x="-12" y="-12" className="fill-logo-green text-piece-black" /> : <Sparkles x="-12" y="-12" className="text-board-last-light" />}
            </g>
          ))}
        </>
      );
    case 'maze':
      return (
        <>
          <path d="M0 10H33V32H15V72M135 0V40H160M115 72V51H90M40 72V59H58" className="fill-none stroke-logo-sky/50" strokeWidth="11" />
          <Forklift x="39" y="9" width="50" height="50" className="text-piece-white" strokeWidth="1.7" />
          <Package x="90" y="10" width="34" height="34" className="fill-board-last-dark text-piece-black" />
        </>
      );
    case 'numbers':
      return (
        <>
          <rect width="160" height="72" className="fill-board-last-dark" />
          <path d="M56 0H106V62L101 57L96 62L91 57L86 62L81 57L76 62L71 57L66 62L61 57L56 62Z" className="fill-piece-white" transform="rotate(10 81 31)" />
          <path d="M65 11H96M65 18H82M88 18H96M65 25H77M88 25H96M65 33H96" className="stroke-piece-black/50" strokeWidth="3" transform="rotate(10 81 31)" />
          {['2', '+', '5'].map((c, i) => (
            <g key={c} transform={`translate(${42 + i * 37} ${i === 1 ? 46 : 41}) rotate(${(i - 1) * 12})`}>
              <rect x="-15" y="-15" width="30" height="30" rx="6" className={i === 1 ? 'fill-logo-green' : 'fill-header'} />
              <text textAnchor="middle" y="6" className="fill-piece-white text-lg font-bold">{c}</text>
            </g>
          ))}
        </>
      );
  }
}

export function GameArt({ game }: { game: Cover }) {
  return (
    <svg viewBox="0 0 160 72" aria-hidden className="block w-full bg-header">
      <Art game={game} />
    </svg>
  );
}
