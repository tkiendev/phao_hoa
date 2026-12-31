export type FireworkType =
  | 'chrysanthemum'
  | 'peony'
  | 'willow'
  | 'ring'
  | 'double_ring'
  | 'heart'
  | 'palm'
  | 'brocade'
  | 'crossette'
  | 'saturn'
  | 'fountain'
  | 'new_year_text';

export type FireworkSelection = FireworkType | 'random';

export type SceneTheme = 'harbor' | 'mountains' | 'cosmos';

export type ShowMode = 'auto' | 'finale' | 'manual';

export type MusicTrackId = 'midnight-piano' | 'starlight-box' | 'serene-pad';

export interface MusicTrackInfo {
  id: MusicTrackId;
  title: string;
  subtitle: string;
  bpm: number;
}

export const MUSIC_TRACKS: MusicTrackInfo[] = [
  {
    id: 'midnight-piano',
    title: 'Đêm Giao Thừa Êm Đềm',
    subtitle: 'Piano điện & Pad ấm áp',
    bpm: 66,
  },
  {
    id: 'starlight-box',
    title: 'Ánh Sao Bến Cảng',
    subtitle: 'Celesta & Đàn hạc lung linh',
    bpm: 74,
  },
  {
    id: 'serene-pad',
    title: 'Tĩnh Lặng Ngân Hà',
    subtitle: 'Ambient sâu lắng & chuông gió',
    bpm: 58,
  },
];

export interface FireworkTypeOption {
  id: FireworkSelection;
  label: string;
  shortDesc: string;
}

export const FIREWORK_OPTIONS: FireworkTypeOption[] = [
  { id: 'random', label: 'Ngẫu nhiên', shortDesc: 'Tự chọn đa dạng sắc màu' },
  { id: 'chrysanthemum', label: 'Hoa Cúc', shortDesc: 'Cầu tia dài rực rỡ' },
  { id: 'peony', label: 'Mẫu Đơn', shortDesc: 'Hai lớp lõi nhụy tương phản' },
  { id: 'willow', label: 'Liễu Rủ Vàng', shortDesc: 'Tia rủ mềm cháy lâu óng ánh' },
  { id: 'brocade', label: 'Vương Miện', shortDesc: 'Kim tuyến lấp lánh nổ lách tách' },
  { id: 'crossette', label: 'Pháo Nở Kép', shortDesc: 'Phân nhánh 4 chiều giữa trời' },
  { id: 'double_ring', label: 'Vòng Kép', shortDesc: 'Hai vòng ánh sáng đồng tâm' },
  { id: 'heart', label: 'Trái Tim 3D', shortDesc: 'Hình trái tim lãng mạn' },
  { id: 'palm', label: 'Cây Cọ Vàng', shortDesc: 'Nhánh lớn xòe rộng lấp lánh' },
  { id: 'saturn', label: 'Sao Thổ', shortDesc: 'Lõi cầu rực và vành đai xoay' },
  { id: 'fountain', label: 'Đài Phun Lửa', shortDesc: 'Phun tia sáng từ mặt hồ' },
];

export interface SceneThemeOption {
  id: SceneTheme;
  label: string;
  desc: string;
}

export const SCENE_THEMES: SceneThemeOption[] = [
  { id: 'harbor', label: 'Bến Cảng Đêm', desc: 'Thành phố ánh đèn & cầu dây văng' },
  { id: 'mountains', label: 'Hồ Núi Non', desc: 'Núi non hùng vĩ & đèn hoa đăng' },
  { id: 'cosmos', label: 'Đài Ngân Hà', desc: 'Trời sao bao la & gương vô cực' },
];

export interface AudioSettings {
  started: boolean;
  muted: boolean;
  sfxVolume: number;
  musicVolume: number;
  musicEnabled: boolean;
  trackId: MusicTrackId;
}

export interface GraphicsSettings {
  theme: SceneTheme;
  bloomIntensity: number; // 0.6 .. 2.2
  autoCamera: boolean;
  showStars: boolean;
}

export interface ShowStats {
  launchedCount: number;
  activeParticles: number;
  fps: number;
}
