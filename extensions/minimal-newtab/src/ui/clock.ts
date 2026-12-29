const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'] as const;

export interface ClockFormatResult {
  time: string;
  date: string;
}

export function formatClock(now: Date, showSeconds: boolean): ClockFormatResult {
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  const time = showSeconds ? `${hours}:${minutes}:${seconds}` : `${hours}:${minutes}`;
  const date = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日 ${WEEKDAYS[now.getDay()]}`;
  return { time, date };
}

export interface ClockElements {
  section: HTMLElement;
  time: HTMLElement;
  date: HTMLElement;
}

export interface ClockController {
  update(showClock: boolean, showSeconds: boolean): void;
  refreshNow(): void;
  dispose(): void;
}

export function createClock(elements: ClockElements): ClockController {
  let showClock = true;
  let showSeconds = false;
  let timer: number | null = null;

  const clearTimer = (): void => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  };

  const render = (): void => {
    const { time, date } = formatClock(new Date(), showSeconds);
    if (elements.time.textContent !== time) elements.time.textContent = time;
    if (elements.date.textContent !== date) elements.date.textContent = date;
    elements.time.setAttribute('datetime', new Date().toISOString());
  };

  const schedule = (): void => {
    clearTimer();
    if (!showClock) return;
    const now = new Date();
    let delay: number;
    if (showSeconds) {
      delay = 1000 - now.getMilliseconds();
    } else {
      delay = (60 - now.getSeconds()) * 1000 - now.getMilliseconds();
    }
    timer = window.setTimeout(() => {
      render();
      schedule();
    }, Math.max(120, delay));
  };

  const onVisibility = (): void => {
    if (document.visibilityState === 'visible' && showClock) {
      render();
      schedule();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  const refreshNow = (): void => {
    if (!showClock) return;
    render();
  };

  return {
    update(nextShowClock: boolean, nextShowSeconds: boolean): void {
      const changed = nextShowClock !== showClock || nextShowSeconds !== showSeconds;
      showClock = nextShowClock;
      showSeconds = nextShowSeconds;
      elements.section.hidden = !showClock;
      if (!showClock) {
        clearTimer();
        return;
      }
      render();
      if (changed || timer === null) schedule();
    },
    refreshNow,
    dispose(): void {
      clearTimer();
      document.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
