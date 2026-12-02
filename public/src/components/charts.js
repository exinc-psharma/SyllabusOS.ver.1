import { $, COLORS } from '../utils.js';
import { state } from '../state.js';

function renderDoughnutWithLegend(map, unitSuffix, headingText) {
    const canvas = $('credits-chart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (state.creditsChart) state.creditsChart.destroy();

    const heading = canvas.closest('.card-section')?.querySelector('h2');
    if (heading && headingText) heading.textContent = headingText;

    const legendEl = $('credits-legend');
    const keys = Object.keys(map);
    const values = Object.values(map);

    if (legendEl) {
        legendEl.innerHTML = keys.map((label, i) => {
            const color = COLORS[i % COLORS.length];
            const valText = unitSuffix ? `${values[i]}${unitSuffix}` : `${values[i]}`;
            return `<div class="legend-item"><div class="legend-dot" style="background:${color}"></div><div class="legend-label">${label}</div><div class="legend-value">${valText}</div></div>`;
        }).join('');
    }

    state.creditsChart = new Chart(ctx, {
        type: 'doughnut',
        data: { labels: keys, datasets: [{ data: values, backgroundColor: COLORS, borderWidth: 2, borderColor: '#020617', hoverOffset: 4 }] },
        options: { responsive: true, maintainAspectRatio: true, cutout: '60%', plugins: { legend: { display: false } } }
    });
}

export function renderCreditsChart(courses) {
    const map = {};
    courses.forEach(c => { map[c.course_name || c.type] = parseInt(c.credits) || 0; });
    renderDoughnutWithLegend(map, ' cr', 'Credits Distribution');
}

export function renderWeightChart(deliverables) {
    const map = {};
    deliverables.forEach(d => {
        const w = parseInt(d.weight);
        map[d.name || d.type] = Number.isNaN(w) ? 1 : w;
    });
    const hasWeights = deliverables.some(d => parseInt(d.weight) > 0);
    renderDoughnutWithLegend(map, hasWeights ? '%' : '', hasWeights ? 'Assessment Weight Distribution' : 'Assessment Breakdown');
}

export function renderCategoryChart(deliverables) {
    const canvas = $('units-chart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const catMap = {}; deliverables.forEach(d => { const c = d.category || d.type || 'other'; catMap[c] = (catMap[c] || 0) + 1; });
    if (state.unitsChart) state.unitsChart.destroy();

    state.unitsChart = new Chart(ctx, {
        type: 'bar',
        data: { labels: Object.keys(catMap).map(k => k.charAt(0).toUpperCase() + k.slice(1)), datasets: [{ label: 'Count', data: Object.values(catMap), backgroundColor: COLORS, borderRadius: 4, barThickness: 24 }] },
        options: { responsive: true, maintainAspectRatio: true, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { stepSize: 1, font: { size: 10 }, color: '#94A3B8' }, grid: { color: '#334155' } }, x: { ticks: { font: { size: 9 }, color: '#94A3B8' }, grid: { display: false } } } }
    });
}
