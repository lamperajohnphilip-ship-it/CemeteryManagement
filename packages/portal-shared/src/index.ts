export type Theme = 'dark' | 'light';

export type PortalScreen =
  | 'dashboard'
  | 'inquiries'
  | 'mapping'
  | 'announcements'
  | 'about'
  | 'contact';

export type ThemeColors = {
  appBg: string;
  boneDim: string;
  boneMuted: string;
  cardBg: string;
  divider: string;
  gold: string;
  goldBorder: string;
  goldHover: string;
  inputBg: string;
  inputBorder: string;
  modalBg: string;
  navBg: string;
  sectionBg: string;
  stone: string;
  text: string;
  textDim: string;
  textMuted: string;
  toggleRowBg: string;
};

export const themeColors: Record<Theme, ThemeColors> = {
  dark: {
    appBg: '#0A140F',
    boneDim: '#769081',
    boneMuted: '#9BB0A3',
    cardBg: '#111E17',
    divider: '#1C3126',
    gold: '#D4AE72',
    goldBorder: 'rgba(212,174,114,0.34)',
    goldHover: 'rgba(212,174,114,0.14)',
    inputBg: '#0D1913',
    inputBorder: '#33483B',
    modalBg: '#111E17',
    navBg: '#0D2317',
    sectionBg: '#16271F',
    stone: '#0A140F',
    text: '#F2F5F1',
    textDim: '#769081',
    textMuted: '#9BB0A3',
    toggleRowBg: '#16271F',
  },
  light: {
    appBg: '#FAFBF9',
    boneDim: '#6B8275',
    boneMuted: '#4B6356',
    cardBg: '#FFFFFF',
    divider: '#EDF2EE',
    gold: '#14532D',
    goldBorder: '#C4DFCF',
    goldHover: '#E8F3ED',
    inputBg: '#FFFFFF',
    inputBorder: '#CBD6CF',
    modalBg: '#FFFFFF',
    navBg: '#14532D',
    sectionBg: '#F4F7F5',
    stone: '#FFFFFF',
    text: '#112A1E',
    textDim: '#6B8275',
    textMuted: '#4B6356',
    toggleRowBg: '#F4F7F5',
  },
};

export const PORTAL_NAV_ITEMS: {
  screen: PortalScreen;
  path: string;
  label: string;
  icon: 'grid' | 'message-circle' | 'map' | 'bell' | 'info' | 'phone';
}[] = [
  { screen: 'dashboard', path: '/dashboard', label: 'DASHBOARD', icon: 'grid' },
  { screen: 'inquiries', path: '/inquiries', label: 'INQUIRIES', icon: 'message-circle' },
  { screen: 'mapping', path: '/grave-mapping', label: 'GRAVE MAPPING', icon: 'map' },
  { screen: 'announcements', path: '/announcements', label: 'ANNOUNCEMENTS', icon: 'bell' },
  { screen: 'about', path: '/about-us', label: 'ABOUT US', icon: 'info' },
  { screen: 'contact', path: '/contact-us', label: 'CONTACT US', icon: 'phone' },
];

export const REMEMBRANCE_QUOTES = [
  {
    text: 'Those we love never truly leave us. They live on in the kindness they shared and the memories we cherish.',
    author: 'Timeless Remembrance',
  },
  { text: 'To live in hearts we leave behind is not to die.', author: 'Thomas Campbell' },
  {
    text: 'What we have once enjoyed deeply we can never lose; all that we love deeply becomes a part of us.',
    author: 'Helen Keller',
  },
  {
    text: 'In the quiet garden of memory, love remains eternal, pure, and everlasting.',
    author: 'Words of Solace',
  },
  {
    text: 'May their memory be a guiding light, a silent blessing, and an everlasting peace.',
    author: 'Memorial Blessing',
  },
  {
    text: 'Grief is the price we pay for love, and love endures beyond the horizon of time.',
    author: 'Words of Peace',
  },
] as const;

export const DASHBOARD_QUICK_ACTIONS = [
  {
    screen: 'mapping',
    path: '/grave-mapping',
    title: 'Locate a Grave',
    subtitle: 'Interactive Cemetery Map',
    mobileIcon: '🗺️',
  },
  {
    screen: 'inquiries',
    path: '/inquiries',
    title: 'Submit Inquiry',
    subtitle: 'Burial Assistance & Help',
    mobileIcon: '✉️',
  },
  {
    screen: 'announcements',
    path: '/announcements',
    title: 'Announcements',
    subtitle: 'Public Notices & Guidelines',
    mobileIcon: '📢',
  },
] as const;
