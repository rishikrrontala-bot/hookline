/** Adapted from the Glass Effect skill's spring lens. Labels stay stationary. */
export function glassLens(track: HTMLElement) {
  const lens = document.createElement('span');
  lens.className = 'glass-lens';
  lens.setAttribute('aria-hidden', 'true');
  track.prepend(lens);

  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let target: HTMLButtonElement | null = null;
  let left = 0;
  let right = 0;
  let targetLeft = 0;
  let targetRight = 0;
  let leftVelocity = 0;
  let rightVelocity = 0;
  let frame = 0;
  let lastTime = 0;
  let glint: Animation | undefined;

  function paint() {
    lens.style.transform = `translate3d(${left}px, 0, 0)`;
    lens.style.width = `${Math.max(0, right - left)}px`;
  }

  function settle() {
    cancelAnimationFrame(frame);
    frame = leftVelocity = rightVelocity = 0;
    left = targetLeft;
    right = targetRight;
    paint();
  }

  function tick(time: number) {
    const dt = Math.min(0.025, Math.max(0.001, (time - lastTime) / 1000)) / 4;
    lastTime = time;
    const forward = targetLeft + targetRight > left + right;
    const lead = 34;
    const follow = 23;
    const p = forward ? follow : lead;
    const q = forward ? lead : follow;
    for (let i = 0; i < 4; i++) {
      leftVelocity += dt * ((targetLeft - left) * p * p - 1.82 * p * leftVelocity);
      rightVelocity += dt * ((targetRight - right) * q * q - 1.82 * q * rightVelocity);
      left += leftVelocity * dt;
      right += rightVelocity * dt;
      const excess = (right - left - (targetRight - targetLeft) * 1.36) / 2;
      if (excess > 0) {
        left += excess;
        right -= excess;
      }
    }
    if (Math.abs(targetLeft - left) + Math.abs(targetRight - right) < 0.2 &&
        Math.abs(leftVelocity) + Math.abs(rightVelocity) < 6) {
      settle();
      return;
    }
    paint();
    frame = requestAnimationFrame(tick);
  }

  function select(button: HTMLButtonElement, animate = true) {
    const previous = target;
    target = button;
    const box = button.getBoundingClientRect();
    const base = track.getBoundingClientRect();
    targetLeft = box.left - base.left - track.clientLeft + track.scrollLeft;
    targetRight = targetLeft + box.width;
    lens.style.top = `${box.top - base.top - track.clientTop + track.scrollTop}px`;
    lens.style.height = `${box.height}px`;
    glint?.cancel();
    if (!animate || !previous || motion.matches) {
      settle();
      return;
    }

    if (!frame) {
      lastTime = performance.now();
      frame = requestAnimationFrame(tick);
    }
    glint = lens.animate?.(
      [{ backgroundPosition: '150% 0' }, { backgroundPosition: '-50% 0' }],
      { duration: 330, easing: 'ease-out', direction: targetLeft > left ? 'normal' : 'reverse' },
    );
  }

  const measure = () => { if (target) select(target, false); };
  const observer = new ResizeObserver(measure);
  observer.observe(track);
  track.querySelectorAll('button').forEach((button) => observer.observe(button));
  motion.addEventListener('change', measure);

  return {
    select,
    destroy() {
      observer.disconnect();
      motion.removeEventListener('change', measure);
      cancelAnimationFrame(frame);
      glint?.cancel();
      lens.remove();
    },
  };
}
