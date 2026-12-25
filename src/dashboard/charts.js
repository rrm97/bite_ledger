/**
 * Dependency-free interactive SVG charts for BiteLedger.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

function fmtINR(v) {
  return '₹' + Math.round(v || 0).toLocaleString('en-IN');
}

function fmtShortINR(v) {
  if (v >= 100000) return '₹' + (v / 100000).toFixed(1) + 'L';
  if (v >= 1000) return '₹' + (v / 1000).toFixed(1) + 'k';
  return '₹' + Math.round(v);
}

function attachTooltip(el, tooltipEl, html) {
  if (!tooltipEl) return;
  el.addEventListener('mouseenter', (e) => {
    tooltipEl.innerHTML = html;
    tooltipEl.classList.remove('hidden');
    positionTooltip(tooltipEl, e);
  });
  el.addEventListener('mousemove', (e) => positionTooltip(tooltipEl, e));
  el.addEventListener('mouseleave', () => tooltipEl.classList.add('hidden'));
}

function positionTooltip(tooltipEl, e) {
  const pad = 12;
  let left = e.clientX + pad;
  let top = e.clientY - 12;
  if (left + 190 > window.innerWidth) left = e.clientX - 190;
  if (top < 8) top = 8;
  tooltipEl.style.left = `${left}px`;
  tooltipEl.style.top = `${top}px`;
}

export function renderMonthlyStackedChart(container, months, tooltipEl, onSelectMonth) {
  container.innerHTML = '';
  if (!months || months.length === 0) {
    container.innerHTML = '<div class="muted-text">No monthly data in selected range.</div>';
    return;
  }

  const data = months.slice(-14); // keep readable up to last 14 months
  const width = Math.max(540, container.clientWidth || 640);
  const height = 240;
  const padLeft = 56;
  const padRight = 16;
  const padTop = 16;
  const padBottom = 38;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const maxVal = Math.max(100, ...data.map((m) => m.totalSpent));
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', String(height));

  // Horizontal gridlines
  const ticks = 4;
  for (let i = 0; i <= ticks; i++) {
    const val = (maxVal * i) / ticks;
    const y = padTop + chartH - (chartH * i) / ticks;

    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', String(padLeft));
    line.setAttribute('x2', String(width - padRight));
    line.setAttribute('y1', String(y));
    line.setAttribute('y2', String(y));
    line.setAttribute('stroke', '#262d3d');
    line.setAttribute('stroke-dasharray', i === 0 ? 'none' : '3,3');
    svg.appendChild(line);

    const lbl = document.createElementNS(SVG_NS, 'text');
    lbl.setAttribute('x', String(padLeft - 8));
    lbl.setAttribute('y', String(y + 4));
    lbl.setAttribute('text-anchor', 'end');
    lbl.setAttribute('fill', '#8b96a8');
    lbl.setAttribute('font-size', '11');
    lbl.textContent = fmtShortINR(val);
    svg.appendChild(lbl);
  }

  const slotW = chartW / data.length;
  const barW = Math.min(36, Math.max(12, slotW * 0.56));

  data.forEach((m, idx) => {
    const x = padLeft + idx * slotW + (slotW - barW) / 2;
    const swiggyH = (m.swiggySpent / maxVal) * chartH;
    const zomatoH = (m.zomatoSpent / maxVal) * chartH;

    const group = document.createElementNS(SVG_NS, 'g');
    group.style.cursor = onSelectMonth ? 'pointer' : 'default';

    // Swiggy bar (bottom)
    if (swiggyH > 0) {
      const r1 = document.createElementNS(SVG_NS, 'rect');
      r1.setAttribute('x', String(x));
      r1.setAttribute('y', String(padTop + chartH - swiggyH));
      r1.setAttribute('width', String(barW));
      r1.setAttribute('height', String(swiggyH));
      r1.setAttribute('rx', zomatoH > 0 ? '0' : '4');
      r1.setAttribute('fill', '#fc8019');
      group.appendChild(r1);
    }

    // Zomato bar (stacked on top)
    if (zomatoH > 0) {
      const r2 = document.createElementNS(SVG_NS, 'rect');
      r2.setAttribute('x', String(x));
      r2.setAttribute('y', String(padTop + chartH - swiggyH - zomatoH));
      r2.setAttribute('width', String(barW));
      r2.setAttribute('height', String(zomatoH));
      r2.setAttribute('rx', '4');
      r2.setAttribute('fill', '#e23744');
      group.appendChild(r2);
    }

    // Invisible hover target for easy hovering on small bars
    const hit = document.createElementNS(SVG_NS, 'rect');
    hit.setAttribute('x', String(x - 4));
    hit.setAttribute('y', String(padTop));
    hit.setAttribute('width', String(barW + 8));
    hit.setAttribute('height', String(chartH));
    hit.setAttribute('fill', 'transparent');
    group.appendChild(hit);

    const tipHtml = `
      <strong>${m.label}</strong><br>
      Total: <strong>${fmtINR(m.totalSpent)}</strong> (${m.orderCount} orders)<br>
      <span style="color:#fdba74">Swiggy: ${fmtINR(m.swiggySpent)} (${m.swiggyCount})</span><br>
      <span style="color:#fda4af">Zomato: ${fmtINR(m.zomatoSpent)} (${m.zomatoCount})</span>
    `;
    attachTooltip(group, tooltipEl, tipHtml);

    if (onSelectMonth) {
      group.addEventListener('click', () => onSelectMonth(m));
    }

    svg.appendChild(group);

    // X-axis label
    const xLbl = document.createElementNS(SVG_NS, 'text');
    xLbl.setAttribute('x', String(x + barW / 2));
    xLbl.setAttribute('y', String(height - 12));
    xLbl.setAttribute('text-anchor', 'middle');
    xLbl.setAttribute('fill', '#8b96a8');
    xLbl.setAttribute('font-size', '11');
    xLbl.textContent = m.label.split(' ')[0];
    svg.appendChild(xLbl);
  });

  container.appendChild(svg);
}

export function renderPlatformDonut(container, swiggySpent, zomatoSpent) {
  container.innerHTML = '';
  const total = swiggySpent + zomatoSpent;
  if (total <= 0) {
    container.innerHTML = '<div class="muted-text">No spending data yet.</div>';
    return;
  }

  const swiggyPct = Math.round((swiggySpent / total) * 100);
  const zomatoPct = 100 - swiggyPct;

  const size = 156;
  const r = 58;
  const c = 2 * Math.PI * r;
  const swiggyArc = (swiggySpent / total) * c;
  const zomatoArc = (zomatoSpent / total) * c;

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);

  const bg = document.createElementNS(SVG_NS, 'circle');
  bg.setAttribute('cx', String(size / 2));
  bg.setAttribute('cy', String(size / 2));
  bg.setAttribute('r', String(r));
  bg.setAttribute('fill', 'none');
  bg.setAttribute('stroke', '#222836');
  bg.setAttribute('stroke-width', '18');
  svg.appendChild(bg);

  if (swiggyArc > 0) {
    const sCircle = document.createElementNS(SVG_NS, 'circle');
    sCircle.setAttribute('cx', String(size / 2));
    sCircle.setAttribute('cy', String(size / 2));
    sCircle.setAttribute('r', String(r));
    sCircle.setAttribute('fill', 'none');
    sCircle.setAttribute('stroke', '#fc8019');
    sCircle.setAttribute('stroke-width', '18');
    sCircle.setAttribute('stroke-dasharray', `${swiggyArc} ${c}`);
    sCircle.setAttribute('transform', `rotate(-90 ${size / 2} ${size / 2})`);
    svg.appendChild(sCircle);
  }

  if (zomatoArc > 0) {
    const zCircle = document.createElementNS(SVG_NS, 'circle');
    zCircle.setAttribute('cx', String(size / 2));
    zCircle.setAttribute('cy', String(size / 2));
    zCircle.setAttribute('r', String(r));
    zCircle.setAttribute('fill', 'none');
    zCircle.setAttribute('stroke', '#e23744');
    zCircle.setAttribute('stroke-width', '18');
    zCircle.setAttribute('stroke-dasharray', `${zomatoArc} ${c}`);
    zCircle.setAttribute('stroke-dashoffset', String(-swiggyArc));
    zCircle.setAttribute('transform', `rotate(-90 ${size / 2} ${size / 2})`);
    svg.appendChild(zCircle);
  }

  const centerTxt = document.createElementNS(SVG_NS, 'text');
  centerTxt.setAttribute('x', String(size / 2));
  centerTxt.setAttribute('y', String(size / 2 + 5));
  centerTxt.setAttribute('text-anchor', 'middle');
  centerTxt.setAttribute('fill', '#f3f5f8');
  centerTxt.setAttribute('font-size', '15');
  centerTxt.setAttribute('font-weight', '800');
  centerTxt.textContent = fmtShortINR(total);
  svg.appendChild(centerTxt);

  container.appendChild(svg);

  const legend = document.createElement('div');
  legend.style.width = '100%';
  legend.style.display = 'flex';
  legend.style.flexDirection = 'column';
  legend.style.gap = '6px';
  legend.innerHTML = `
    <div style="display:flex;justify-content:space-between;font-size:12.5px;">
      <span><i class="swatch swiggy"></i> Swiggy (${swiggyPct}%)</span>
      <strong>${fmtINR(swiggySpent)}</strong>
    </div>
    <div style="display:flex;justify-content:space-between;font-size:12.5px;">
      <span><i class="swatch zomato"></i> Zomato (${zomatoPct}%)</span>
      <strong>${fmtINR(zomatoSpent)}</strong>
    </div>
  `;
  container.appendChild(legend);
}

export function renderWeekdayChart(container, weekdayTotals, tooltipEl) {
  container.innerHTML = '';
  const maxVal = Math.max(100, ...weekdayTotals.map((w) => w.spent));
  const width = 320;
  const height = 180;
  const padTop = 12;
  const padBottom = 28;
  const chartH = height - padTop - padBottom;

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', String(height));

  const slotW = width / 7;
  const barW = 24;

  weekdayTotals.forEach((w, idx) => {
    const x = idx * slotW + (slotW - barW) / 2;
    const h = (w.spent / maxVal) * chartH;
    const y = padTop + chartH - h;

    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('x', String(x));
    rect.setAttribute('y', String(y));
    rect.setAttribute('width', String(barW));
    rect.setAttribute('height', String(Math.max(2, h)));
    rect.setAttribute('rx', '5');
    rect.setAttribute('fill', idx === 0 || idx === 6 ? '#fc8019' : '#3b82f6');
    attachTooltip(
      rect,
      tooltipEl,
      `<strong>${w.label}</strong><br>${fmtINR(w.spent)} • ${w.count} orders`
    );
    svg.appendChild(rect);

    const txt = document.createElementNS(SVG_NS, 'text');
    txt.setAttribute('x', String(x + barW / 2));
    txt.setAttribute('y', String(height - 8));
    txt.setAttribute('text-anchor', 'middle');
    txt.setAttribute('fill', '#8b96a8');
    txt.setAttribute('font-size', '11');
    txt.textContent = w.label;
    svg.appendChild(txt);
  });

  container.appendChild(svg);
}
