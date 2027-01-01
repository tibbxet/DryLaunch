import React from 'react';
import { BRAND_DARK, BRAND_ORANGE, WORD_DRY, WORD_LAUNCH } from './brand-paths';

/**
 * DryLaunch icon family.
 * One original 24px line set drawn for this product: 1.8px optical stroke,
 * round joins and a consistent 3px inner margin. No third-party icon font.
 */
export interface IconProps extends Omit<React.SVGProps<SVGSVGElement>, 'children'> {
  size?: number | string;
}

const glyphs: Record<string, React.ReactNode> = {
  activity: <><path d="M3 12h4l2.2-6 4.2 12 2.3-6H21" /></>,
  alertCircle: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.8v5.1" /><circle cx="12" cy="16.3" r=".7" fill="currentColor" stroke="none" /></>,
  alertTriangle: <><path d="M12 4.2 21 19.4H3L12 4.2Z" /><path d="M12 9.4v4.3" /><circle cx="12" cy="16.5" r=".7" fill="currentColor" stroke="none" /></>,
  arrowDown: <><path d="M12 4.5v15" /><path d="m6.5 14 5.5 5.5 5.5-5.5" /></>,
  arrowUp: <><path d="M12 19.5v-15" /><path d="m6.5 10 5.5-5.5 5.5 5.5" /></>,
  arrowRight: <><path d="M4.5 12h15" /><path d="m14 6.5 5.5 5.5-5.5 5.5" /></>,
  bookOpen: <><path d="M12 6.4C10.2 5.1 7.6 4.5 4 4.7v13c3.6-.2 6.2.4 8 1.7 1.8-1.3 4.4-1.9 8-1.7v-13c-3.6-.2-6.2.4-8 1.7Z" /><path d="M12 6.4v13" /></>,
  bot: <><rect x="4" y="8" width="16" height="11" rx="3" /><path d="M12 8V4.5" /><circle cx="12" cy="4" r="1.2" /><circle cx="9" cy="13.2" r="1" fill="currentColor" stroke="none" /><circle cx="15" cy="13.2" r="1" fill="currentColor" stroke="none" /><path d="M9.5 16.4h5" /></>,
  check: <><path d="m4.5 12.5 5 5 10-11" /></>,
  checkCircle2: <><circle cx="12" cy="12" r="8.5" /><path d="m8 12.2 2.7 2.8 5.3-5.8" /></>,
  chevronLeft: <><path d="m14.5 5.5-6.5 6.5 6.5 6.5" /></>,
  chevronRight: <><path d="m9.5 5.5 6.5 6.5-6.5 6.5" /></>,
  chevronDown: <><path d="m5.5 9.5 6.5 6.5 6.5-6.5" /></>,
  chrome: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="3.2" /><path d="M12 8.8h8.1M9.3 13.6 5.2 6.6M14.7 13.6l-4.1 7" /></>,
  circle: <><circle cx="12" cy="12" r="8" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.3v5.1l3.3 2" /></>,
  copy: <><rect x="8.5" y="8.5" width="11" height="11" rx="2.2" /><path d="M15.5 8.5V6.8a2.3 2.3 0 0 0-2.3-2.3H6.8a2.3 2.3 0 0 0-2.3 2.3v6.4a2.3 2.3 0 0 0 2.3 2.3h1.7" /></>,
  cpu: <><rect x="7" y="7" width="10" height="10" rx="2" /><rect x="10.3" y="10.3" width="3.4" height="3.4" rx=".8" /><path d="M9.5 3.5V7M14.5 3.5V7M9.5 17v3.5M14.5 17v3.5M3.5 9.5H7M3.5 14.5H7M17 9.5h3.5M17 14.5h3.5" /></>,
  download: <><path d="M12 4v10.5" /><path d="m7.5 10.5 4.5 4.5 4.5-4.5" /><path d="M5 19.5h14" /></>,
  externalLink: <><path d="M13 5h6v6" /><path d="m19 5-8 8" /><path d="M9 6.5H6.5A1.5 1.5 0 0 0 5 8v9.5A1.5 1.5 0 0 0 6.5 19H16a1.5 1.5 0 0 0 1.5-1.5V15" /></>,
  fileBarChart: <><path d="M6.5 3.5h7l4 4V20a.5.5 0 0 1-.5.5H6.5A.5.5 0 0 1 6 20V4a.5.5 0 0 1 .5-.5Z" /><path d="M13.5 3.5v4h4" /><path d="M9 17v-3M12 17v-6M15 17v-4" /></>,
  fileJson: <><path d="M6.5 3.5h7l4 4V20a.5.5 0 0 1-.5.5H6.5A.5.5 0 0 1 6 20V4a.5.5 0 0 1 .5-.5Z" /><path d="M13.5 3.5v4h4" /><path d="M10 11.8c-1 0-1.5.6-1.5 1.5v1.1c0 .7-.3 1.1-.9 1.1.6 0 .9.4.9 1.1v1.1c0 .9.5 1.5 1.5 1.5M14 11.8c1 0 1.5.6 1.5 1.5v1.1c0 .7.3 1.1.9 1.1-.6 0-.9.4-.9 1.1v1.1c0 .9-.5 1.5-1.5 1.5" /></>,
  filePlus2: <><path d="M6.5 3.5h7l4 4V20a.5.5 0 0 1-.5.5H6.5A.5.5 0 0 1 6 20V4a.5.5 0 0 1 .5-.5Z" /><path d="M13.5 3.5v4h4" /><path d="M11.5 11.5v6M8.5 14.5h6" /></>,
  fileText: <><path d="M6.5 3.5h7l4 4V20a.5.5 0 0 1-.5.5H6.5A.5.5 0 0 1 6 20V4a.5.5 0 0 1 .5-.5Z" /><path d="M13.5 3.5v4h4" /><path d="M9 12h6M9 15.5h6M9 8.5h2.5" /></>,
  film: <><rect x="3.5" y="5" width="17" height="14" rx="2.2" /><path d="M8 5v14M16 5v14M3.5 9.5H8M3.5 14.5H8M16 9.5h4.5M16 14.5h4.5" /></>,
  filter: <><path d="M4 5.5h16l-6.2 7.3v5L10.2 16v-3.2L4 5.5Z" /></>,
  flask: <><path d="M9 4h6M10 4v5.1l-5 8.6a1.6 1.6 0 0 0 1.4 2.4h11.2a1.6 1.6 0 0 0 1.4-2.4L14 9.1V4" /><path d="M7.6 15h8.8" /></>,
  folderKanban: <><path d="M3.5 7.2A1.7 1.7 0 0 1 5.2 5.5h4l2 2.2h7.6a1.7 1.7 0 0 1 1.7 1.7v8.4a1.7 1.7 0 0 1-1.7 1.7H5.2a1.7 1.7 0 0 1-1.7-1.7V7.2Z" /><path d="M8 12v3.2M12 11v4.2M16 13v2.2" /></>,
  gitCompare: <><circle cx="7" cy="6" r="2.3" /><circle cx="17" cy="18" r="2.3" /><path d="M7 8.3v4.2a2 2 0 0 0 2 2h6.5" /><path d="M15.3 12.3 17 14.5l1.7-2.2" /><path d="M17 15.7v-4.2a2 2 0 0 0-2-2H8.5" /><path d="M10.7 7.3 8.5 9.5 6.3 7.3" /></>,
  gitPullRequest: <><circle cx="6" cy="5.5" r="2.2" /><circle cx="6" cy="18.5" r="2.2" /><circle cx="18" cy="18.5" r="2.2" /><path d="M6 7.7v8.6" /><path d="M18 16.3v-4.1a3.2 3.2 0 0 0-3.2-3.2H10" /><path d="m12.2 6.8-2.2 2.2 2.2 2.2" /></>,
  github: <><path d="M9 19.2c-4.3 1.3-4.3-2.1-6-2.6M15 21v-3.4c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6.1a4.8 4.8 0 0 0-1.3-3.3 4.4 4.4 0 0 0-.1-3.3s-1-.4-3.4 1.3a11.7 11.7 0 0 0-6.4 0C6.4 2.5 5.4 2.9 5.4 2.9a4.4 4.4 0 0 0-.1 3.3A4.8 4.8 0 0 0 4 9.5c0 4.6 2.7 5.8 5.5 6.1-.5.5-.6 1-.5 2V21" /></>,
  globe: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.2 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.2-3.6-8.5S9.6 5.8 12 3.5Z" /></>,
  image: <><rect x="3.5" y="4.5" width="17" height="15" rx="2.4" /><circle cx="8.6" cy="9.6" r="1.5" /><path d="m4.5 17 4.6-4.4 3.4 3 2.4-2.1 4.6 4.1" /></>,
  info: <><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5.2" /><circle cx="12" cy="8" r=".7" fill="currentColor" stroke="none" /></>,
  key: <><circle cx="8" cy="15.5" r="4" /><path d="m11 12.6 8.2-8.2M16 7.6l2 2M13.7 9.9l1.6 1.6" /></>,
  layers: <><path d="m12 3.8 8.5 4.5-8.5 4.5L3.5 8.3 12 3.8Z" /><path d="m3.5 12 8.5 4.5 8.5-4.5M3.5 15.8l8.5 4.4 8.5-4.4" /></>,
  layoutDashboard: <><rect x="3.5" y="3.5" width="7.2" height="9.2" rx="1.6" /><rect x="13.3" y="3.5" width="7.2" height="5.4" rx="1.6" /><rect x="3.5" y="15.2" width="7.2" height="5.3" rx="1.6" /><rect x="13.3" y="11.4" width="7.2" height="9.1" rx="1.6" /></>,
  lightbulb: <><path d="M8.3 14.5a6 6 0 1 1 7.4 0c-.8.6-1.2 1.2-1.2 2.2H9.5c0-1-.4-1.6-1.2-2.2Z" /><path d="M9.5 19.5h5M10.5 21.3h3" /></>,
  link: <><path d="M10.2 13.8a4 4 0 0 0 5.7 0l3.2-3.2a4 4 0 0 0-5.7-5.7l-1.6 1.6" /><path d="M13.8 10.2a4 4 0 0 0-5.7 0l-3.2 3.2a4 4 0 0 0 5.7 5.7l1.6-1.6" /></>,
  listChecks: <><path d="m3.5 7 2 2 3.5-3.8M12 7h8.5M3.5 15l2 2 3.5-3.8M12 15h8.5" /></>,
  loader: <><path d="M12 3.8a8.2 8.2 0 1 1-8.2 8.2" /><path d="M3.8 12a8.2 8.2 0 0 1 5-7.5" opacity=".45" /></>,
  logOut: <><path d="M10 4.5H6.8A1.8 1.8 0 0 0 5 6.3v11.4a1.8 1.8 0 0 0 1.8 1.8H10" /><path d="M9.5 12h10.5" /><path d="m16 8 4 4-4 4" /></>,
  menu: <><path d="M4 7h16M4 12h16M4 17h16" /></>,
  messageCircle: <><path d="M20.5 11.5a8 8 0 0 1-8.5 8 9 9 0 0 1-3.5-.7L3.5 20.5l1.7-4.6a8 8 0 1 1 15.3-4.4Z" /></>,
  messageSquare: <><path d="M4.5 5.2A1.7 1.7 0 0 1 6.2 3.5h11.6a1.7 1.7 0 0 1 1.7 1.7v9.1a1.7 1.7 0 0 1-1.7 1.7H10l-4.7 3.5v-3.5h-.8a1.7 1.7 0 0 1-1.7-1.7V5.2Z" /></>,
  pencil: <><path d="m4.5 19.5.9-4.2L16.2 4.5a1.6 1.6 0 0 1 2.3 0l1 1a1.6 1.6 0 0 1 0 2.3L8.7 18.6l-4.2.9Z" /><path d="m14.8 6 3.2 3.2" /></>,
  play: <><path d="M7.5 5.4v13.2a.7.7 0 0 0 1.1.6l10.2-6.6a.7.7 0 0 0 0-1.2L8.6 4.8a.7.7 0 0 0-1.1.6Z" /></>,
  plug: <><path d="M9 3.5v5M15 3.5v5" /><path d="M6.5 8.5h11v3.6a5.5 5.5 0 0 1-11 0V8.5Z" /><path d="M12 17.6v3" /></>,
  plus: <><path d="M12 5v14M5 12h14" /></>,
  radio: <><circle cx="12" cy="12" r="2.2" /><path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14" /></>,
  refreshCw: <><path d="M20 7.5V3.8l-2.3 2.3A8.5 8.5 0 0 0 4 9.8" /><path d="M4 16.5v3.7l2.3-2.3A8.5 8.5 0 0 0 20 14.2" /><path d="M4 3.8v3.7h3.7M20 20.2v-3.7h-3.7" /></>,
  save: <><path d="M5.5 3.8h11l3.7 3.7v11.2a1.5 1.5 0 0 1-1.5 1.5h-13a1.5 1.5 0 0 1-1.5-1.5V5.3a1.5 1.5 0 0 1 1.5-1.5Z" /><path d="M7.8 3.8v5.4h7.2V3.8M7.5 20.2v-6.4h9v6.4" /></>,
  scrollText: <><path d="M6.5 4.5h11a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 18V6a1.5 1.5 0 0 1 1.5-1.5Z" /><path d="M8.5 4.5v15M12 8.5h4M12 12h4M12 15.5h2.5" /></>,
  search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.2 4.2" /></>,
  send: <><path d="M20.5 3.5 3.8 10.2l6.4 3.3 3.3 6.4 7-16.4Z" /><path d="m10.2 13.5 4.8-4.8" /></>,
  server: <><rect x="3.5" y="4" width="17" height="6.5" rx="1.8" /><rect x="3.5" y="13.5" width="17" height="6.5" rx="1.8" /><path d="M7 7.2h.1M7 16.7h.1M11 7.2h4M11 16.7h4" /></>,
  settings: <><circle cx="12" cy="12" r="3.1" /><path d="M12 3.2v2.1M12 18.7v2.1M3.2 12h2.1M18.7 12h2.1M5.8 5.8l1.5 1.5M16.7 16.7l1.5 1.5M18.2 5.8l-1.5 1.5M7.3 16.7l-1.5 1.5" /></>,
  shieldAlert: <><path d="M12 3.2 19 6v5.4c0 4.2-2.7 7.6-7 9.4-4.3-1.8-7-5.2-7-9.4V6l7-2.8Z" /><path d="M12 8.2v4.6" /><circle cx="12" cy="15.8" r=".7" fill="currentColor" stroke="none" /></>,
  shieldCheck: <><path d="M12 3.2 19 6v5.4c0 4.2-2.7 7.6-7 9.4-4.3-1.8-7-5.2-7-9.4V6l7-2.8Z" /><path d="m8.5 11.9 2.5 2.5 4.5-5" /></>,
  sparkles: <><path d="M11 3.8 12.8 8l4.2 1.8-4.2 1.8L11 15.8l-1.8-4.2L5 9.8 9.2 8 11 3.8Z" /><path d="m18.2 14 .9 2 2 .9-2 .9-.9 2-.9-2-2-.9 2-.9.9-2ZM5.2 15.5l.7 1.5 1.5.7-1.5.7-.7 1.5-.7-1.5-1.5-.7 1.5-.7.7-1.5Z" /></>,
  square: <><rect x="5" y="5" width="14" height="14" rx="2.4" /></>,
  stopCircle: <><circle cx="12" cy="12" r="8.5" /><rect x="8.8" y="8.8" width="6.4" height="6.4" rx="1.2" /></>,
  terminal: <><rect x="3.5" y="4.5" width="17" height="15" rx="2.4" /><path d="m7.5 9 3.2 3-3.2 3M12.8 15.2h3.8" /></>,
  trash: <><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4l.8-12" /><path d="M10 10.8v5.8M14 10.8v5.8" /></>,
  upload: <><path d="M12 16V5.5" /><path d="m7.5 9.5 4.5-4.5 4.5 4.5" /><path d="M5 19.5h14" /></>,
  userRound: <><circle cx="12" cy="8.2" r="3.8" /><path d="M4.8 20.2a7.2 7.2 0 0 1 14.4 0" /></>,
  users: <><circle cx="9" cy="8.2" r="3.4" /><path d="M2.8 19.5a6.2 6.2 0 0 1 12.4 0" /><path d="M15.5 5.2a3.4 3.4 0 0 1 0 6.2M17 13.4a6.2 6.2 0 0 1 4.2 6.1" /></>,
  x: <><path d="m5.5 5.5 13 13M18.5 5.5l-13 13" /></>,
  xCircle: <><circle cx="12" cy="12" r="8.5" /><path d="m9 9 6 6M15 9l-6 6" /></>,
  zap: <><path d="M13.2 2.8 5 13.4h5.6L10.8 21.2 19 10.6h-5.6l-.2-7.8Z" /></>,
  sun: <><circle cx="12" cy="12" r="3.8" /><path d="M12 2.8v2.3M12 18.9v2.3M2.8 12h2.3M18.9 12h2.3M5.5 5.5l1.6 1.6M16.9 16.9l1.6 1.6M18.5 5.5l-1.6 1.6M7.1 16.9l-1.6 1.6" /></>,
  moon: <><path d="M20.2 14.2A8.6 8.6 0 0 1 9.8 3.8a8.6 8.6 0 1 0 10.4 10.4Z" /></>,
  bell: <><path d="M6.2 10a5.8 5.8 0 0 1 11.6 0c0 5 2 6.2 2 6.2H4.2s2-1.2 2-6.2Z" /><path d="M9.8 19.2a2.5 2.5 0 0 0 4.4 0" /></>,
  sidebar: <><rect x="3.5" y="4.5" width="17" height="15" rx="2.4" /><path d="M9 4.5v15M5.8 8.5h.4M5.8 11.5h.4" /></>,
  command: <><path d="M8.5 8.5h7v7h-7z" /><path d="M8.5 8.5V6.3a2.3 2.3 0 1 0-2.3 2.2h2.3ZM15.5 8.5V6.3a2.3 2.3 0 1 1 2.3 2.2h-2.3ZM8.5 15.5v2.2a2.3 2.3 0 1 1-2.3-2.2h2.3ZM15.5 15.5v2.2a2.3 2.3 0 1 0 2.3-2.2h-2.3Z" /></>,
};

function createIcon(glyph: React.ReactNode) {
  return React.forwardRef<SVGSVGElement, IconProps>(function Icon({ size = 18, className = '', strokeWidth = 1.8, ...rest }, ref) {
    return (
      <svg ref={ref} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" className={`dl-icon ${className}`} aria-hidden="true" focusable="false" {...rest}>
        {glyph}
      </svg>
    );
  });
}

export const Activity = createIcon(glyphs.activity);
export const AlertCircle = createIcon(glyphs.alertCircle);
export const AlertTriangle = createIcon(glyphs.alertTriangle);
export const ArrowDown = createIcon(glyphs.arrowDown);
export const ArrowUp = createIcon(glyphs.arrowUp);
export const ArrowRight = createIcon(glyphs.arrowRight);
export const BookOpen = createIcon(glyphs.bookOpen);
export const Bot = createIcon(glyphs.bot);
export const Check = createIcon(glyphs.check);
export const CheckCircle2 = createIcon(glyphs.checkCircle2);
export const ChevronLeft = createIcon(glyphs.chevronLeft);
export const ChevronRight = createIcon(glyphs.chevronRight);
export const ChevronDown = createIcon(glyphs.chevronDown);
export const Chrome = createIcon(glyphs.chrome);
export const Circle = createIcon(glyphs.circle);
export const Clock = createIcon(glyphs.clock);
export const Copy = createIcon(glyphs.copy);
export const Cpu = createIcon(glyphs.cpu);
export const Download = createIcon(glyphs.download);
export const ExternalLink = createIcon(glyphs.externalLink);
export const FileBarChart = createIcon(glyphs.fileBarChart);
export const FileJson = createIcon(glyphs.fileJson);
export const FilePlus2 = createIcon(glyphs.filePlus2);
export const FileText = createIcon(glyphs.fileText);
export const Film = createIcon(glyphs.film);
export const Filter = createIcon(glyphs.filter);
export const FlaskConical = createIcon(glyphs.flask);
export const FolderKanban = createIcon(glyphs.folderKanban);
export const GitCompare = createIcon(glyphs.gitCompare);
export const GitPullRequest = createIcon(glyphs.gitPullRequest);
export const Github = createIcon(glyphs.github);
export const Globe = createIcon(glyphs.globe);
export const ImageIcon = createIcon(glyphs.image);
export const Info = createIcon(glyphs.info);
export const KeyRound = createIcon(glyphs.key);
export const Layers = createIcon(glyphs.layers);
export const LayoutDashboard = createIcon(glyphs.layoutDashboard);
export const Lightbulb = createIcon(glyphs.lightbulb);
export const Link2 = createIcon(glyphs.link);
export const ListChecks = createIcon(glyphs.listChecks);
export const Loader2 = createIcon(glyphs.loader);
export const LogOut = createIcon(glyphs.logOut);
export const Menu = createIcon(glyphs.menu);
export const MessageCircle = createIcon(glyphs.messageCircle);
export const MessageSquare = createIcon(glyphs.messageSquare);
export const Pencil = createIcon(glyphs.pencil);
export const Play = createIcon(glyphs.play);
export const Plug = createIcon(glyphs.plug);
export const Plus = createIcon(glyphs.plus);
export const Radio = createIcon(glyphs.radio);
export const RefreshCw = createIcon(glyphs.refreshCw);
export const Save = createIcon(glyphs.save);
export const ScrollText = createIcon(glyphs.scrollText);
export const Search = createIcon(glyphs.search);
export const Send = createIcon(glyphs.send);
export const Server = createIcon(glyphs.server);
export const Settings2 = createIcon(glyphs.settings);
export const ShieldAlert = createIcon(glyphs.shieldAlert);
export const ShieldCheck = createIcon(glyphs.shieldCheck);
export const Sparkles = createIcon(glyphs.sparkles);
export const Square = createIcon(glyphs.square);
export const StopCircle = createIcon(glyphs.stopCircle);
export const Terminal = createIcon(glyphs.terminal);
export const Trash2 = createIcon(glyphs.trash);
export const Upload = createIcon(glyphs.upload);
export const UserRound = createIcon(glyphs.userRound);
export const Users = createIcon(glyphs.users);
export const X = createIcon(glyphs.x);
export const XCircle = createIcon(glyphs.xCircle);
export const Zap = createIcon(glyphs.zap);
export const Sun = createIcon(glyphs.sun);
export const Moon = createIcon(glyphs.moon);
export const Bell = createIcon(glyphs.bell);
export const Sidebar = createIcon(glyphs.sidebar);
export const Command = createIcon(glyphs.command);

type BrandTone = 'auto' | 'dark' | 'light' | 'mono';

/** DryLaunch mark: interlocking chain-arrow glyph. Ink follows currentColor, arrow stays orange. */
export function BrandMark({ height = 32, tone = 'auto', className = '' }: { height?: number; tone?: BrandTone; className?: string }) {
  return (
    <svg width={(height * 177) / 153} height={height} viewBox="0 0 177 153" className={`brand-svg tone-${tone} ${className}`.trim()} aria-hidden="true" focusable="false">
      <path className="bi-ink" d={BRAND_DARK} />
      <path className="bi-accent" d={BRAND_ORANGE} />
    </svg>
  );
}

/** Full DryLaunch lockup: mark plus the cut "DryLaunch" wordmark. */
export function BrandLockup({ height = 26, tone = 'auto', className = '' }: { height?: number; tone?: BrandTone; className?: string }) {
  return (
    <svg width={(height * 694) / 153} height={height} viewBox="0 0 694 153" className={`brand-svg tone-${tone} ${className}`.trim()} role="img" aria-label="DryLaunch" focusable="false">
      <path className="bi-ink" d={BRAND_DARK} />
      <path className="bi-accent" d={BRAND_ORANGE} />
      <g transform="translate(195 144) scale(0.0166667 -0.0166667)">
        <path className="bi-ink" d={WORD_DRY} />
        <path className="bi-accent" d={WORD_LAUNCH} />
      </g>
    </svg>
  );
}
