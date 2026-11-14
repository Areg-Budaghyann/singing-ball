/** Как музыка из динамика доходит до микрофона. Измеряется на шаге «Музыка». */
export interface MusicModel {
  /** задержка от программы до микрофона, с (выход звука, Bluetooth/HDMI, путь по воздуху) */
  delay: number;
  /** «хвост» эха комнаты, с */
  tau: number;
  /** коэффициент передачи по каждой полосе: мощность у микрофона / мощность опорного сигнала */
  gains: number[];
  /** во сколько раз завышать музыку при вычитании — запас на неточность модели (подбирается при калибровке) */
  over: number;
}

/** Обработка звука, которую браузер оставил включённой, хотя мы просили её выключить. */
export interface MicProcessing {
  echoCancellation?: boolean;
  noiseSuppression?: boolean;
  autoGainControl?: boolean;
}

export interface CalibrationIssue {
  level: 'warn' | 'bad';
  text: string;
}

export type CalibrationGrade = 'good' | 'ok' | 'poor';

/** Что намеряли — для отчёта на экране калибровки. Все уровни — дБ в шкале полосы голоса. */
export interface CalibrationMetrics {
  noiseDb: number;
  /** верхняя граница фона: шум комнаты и остаток музыки после вычитания */
  gateDb: number;
  /** музыка у микрофона (громкие места); null — шаг пропущен */
  musicDb: number | null;
  /** что осталось от музыки после вычитания */
  musicResidualDb: number | null;
  musicDelayMs: number | null;
  /** насколько хорошо модель объясняет музыку у микрофона, 0..1 */
  musicFit: number | null;
  quietDb: number;
  loudDb: number;
  grade: CalibrationGrade;
  issues: CalibrationIssue[];
}

/**
 * Калибровка голоса. Сохраняется в localStorage.
 * Голос = микрофон − шум − музыка (по полосам), затем громкость в дБ переводится в высоту шарика:
 * low → низ, high → верх.
 */
export interface Calibration {
  version: 2;
  /** число полос на момент калибровки — если настройка изменится, калибровка недействительна */
  bands: number;
  /** мощность шума комнаты по полосам */
  noise: number[];
  music: MusicModel | null;
  gate: number;
  low: number;
  high: number;
  /** микрофон, на котором калибровали */
  deviceId?: string;
  createdAt: number;
  metrics?: CalibrationMetrics;
}
