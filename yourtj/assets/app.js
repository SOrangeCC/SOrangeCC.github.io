const state = {
  courses: [],
  filtered: [],
  page: 1,
  pageSize: 24,
  filters: {
    query: '',
    department: '',
    term: '',
    hasReviews: false,
    sort: 'reviews',
  },
  manifest: null,
  wiki: null,
  wikiRendered: false,
  courseCache: new Map(),
  routeToken: 0,
  tocSearchBound: false,
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString('zh-CN');
}

function formatCredit(value) {
  const credit = Number(value || 0) / 10;
  return Number.isInteger(credit) ? String(credit) : credit.toFixed(1);
}

function formatRating(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  return Number(value).toFixed(1);
}

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Asia/Shanghai',
  }).format(date);
}

function renderStars(value) {
  const rating = Number(value || 0);
  const rounded = Math.max(0, Math.min(5, Math.round(rating)));
  return `${'★'.repeat(rounded)}${'☆'.repeat(5 - rounded)}`;
}

function debounce(fn, delay = 180) {
  let timer = null;
  return (...args) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), delay);
  };
}

function showLoading(text = '正在加载数据…') {
  const loading = $('#loading');
  const label = $('#loading-text');
  if (label) label.textContent = text;
  if (loading) loading.hidden = false;
}

function hideLoading() {
  const loading = $('#loading');
  if (loading) loading.hidden = true;
}

function setView(name) {
  for (const view of ['courses', 'course', 'wiki']) {
    const element = $(`#view-${view}`);
    if (element) element.hidden = view !== name;
  }
  for (const link of $$('.top-nav a')) {
    const active = link.dataset.nav === (name === 'course' ? 'courses' : name);
    link.classList.toggle('active', active);
  }
}

function errorBox(message) {
  return `<div class="error-box">${escapeHtml(message)}</div>`;
}

function populateFilters() {
  const departments = [...new Set(state.courses.map((course) => course.department).filter(Boolean))].sort(
    (a, b) => a.localeCompare(b, 'zh-CN')
  );
  const terms = [...new Set(state.courses.flatMap((course) => course.recentTerms || []).filter(Boolean))].sort((a, b) => {
    if (a === '其他') return 1;
    if (b === '其他') return -1;
    return b.localeCompare(a);
  });

  const departmentFilter = $('#department-filter');
  const termFilter = $('#term-filter');
  for (const department of departments) {
    const option = document.createElement('option');
    option.value = department;
    option.textContent = department;
    departmentFilter.appendChild(option);
  }
  for (const term of terms) {
    const option = document.createElement('option');
    option.value = term;
    option.textContent = term;
    termFilter.appendChild(option);
  }
}

function updateStats() {
  const counts = state.manifest?.counts;
  const totalCourses = counts?.courses ?? state.courses.length;
  const reviewed = counts?.coursesWithReviews ?? state.courses.filter((course) => course.reviewCount > 0).length;
  const reviewAssociations =
    counts?.reviewAssociations ?? state.courses.reduce((sum, course) => sum + (course.reviewCount || 0), 0);
  const uniqueReviews = counts?.uniqueReviews ?? reviewAssociations;

  $('#stat-courses').textContent = formatNumber(totalCourses);
  $('#stat-reviewed').textContent = formatNumber(reviewed);
  $('#stat-reviews').textContent = formatNumber(reviewAssociations);
  $('#stat-unique-reviews').textContent = formatNumber(uniqueReviews);
}

function sortCourses(courses) {
  const sorted = [...courses];
  switch (state.filters.sort) {
    case 'rating':
      sorted.sort(
        (a, b) =>
          Number(b.ratingAvg || 0) - Number(a.ratingAvg || 0) ||
          Number(b.reviewCount || 0) - Number(a.reviewCount || 0) ||
          a.name.localeCompare(b.name, 'zh-CN')
      );
      break;
    case 'name':
      sorted.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
      break;
    case 'code':
      sorted.sort((a, b) => String(a.primaryCode || '').localeCompare(String(b.primaryCode || '')));
      break;
    case 'reviews':
    default:
      sorted.sort(
        (a, b) =>
          Number(b.reviewCount || 0) - Number(a.reviewCount || 0) ||
          Number(b.ratingAvg || 0) - Number(a.ratingAvg || 0) ||
          a.name.localeCompare(b.name, 'zh-CN')
      );
      break;
  }
  return sorted;
}

function applyFilters() {
  const query = state.filters.query.trim().toLowerCase();
  const result = state.courses.filter((course) => {
    if (state.filters.department && course.department !== state.filters.department) return false;
    if (state.filters.term && !(course.recentTerms || []).includes(state.filters.term)) return false;
    if (state.filters.hasReviews && !(course.reviewCount > 0)) return false;
    if (!query) return true;
    const haystack = [
      course.name,
      course.primaryCode,
      course.teacherName,
      course.department,
      ...(course.instructors || []),
      ...(course.aliases || []),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(query);
  });
  state.filtered = sortCourses(result);
  state.page = 1;
  renderCourseList();
  updateQuickFilterState();
}

function latestTermValue() {
  const termFilter = $('#term-filter');
  return termFilter?.options?.[1]?.value || '';
}

function updateQuickFilterState() {
  const latestTerm = latestTermValue();
  for (const button of $$('.quick-filters button[data-quick]')) {
    const kind = button.dataset.quick;
    let active = false;
    if (kind === 'rating') active = state.filters.sort === 'rating';
    if (kind === 'reviews') active = Boolean(state.filters.hasReviews);
    if (kind === 'term') active = Boolean(latestTerm) && state.filters.term === latestTerm;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
}

function resetCourseFilters() {
  state.filters = {
    query: '',
    department: '',
    term: '',
    hasReviews: false,
    sort: 'reviews',
  };
  $('#search-input').value = '';
  $('#department-filter').value = '';
  $('#term-filter').value = '';
  $('#reviews-only').checked = false;
  $('#sort-select').value = 'reviews';
  applyFilters();
}

function pageSequence(current, total) {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const pages = new Set([1, total, current - 1, current, current + 1]);
  const sorted = [...pages].filter((page) => page >= 1 && page <= total).sort((a, b) => a - b);
  const sequence = [];
  let previous = 0;
  for (const page of sorted) {
    if (previous && page - previous > 1) sequence.push('…');
    sequence.push(page);
    previous = page;
  }
  return sequence;
}

function renderPagination() {
  const totalPages = Math.max(1, Math.ceil(state.filtered.length / state.pageSize));
  const container = $('#pagination');
  container.innerHTML = '';
  if (totalPages <= 1) return;

  const createButton = (label, page, options = {}) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    if (options.active) button.classList.add('active');
    if (options.disabled) button.disabled = true;
    if (options.label) button.setAttribute('aria-label', options.label);
    if (!options.disabled && typeof page === 'number') {
      button.addEventListener('click', () => {
        state.page = page;
        renderCourseList();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }
    return button;
  };

  container.appendChild(
    createButton('上一页', state.page - 1, {
      disabled: state.page <= 1,
      label: '上一页',
    })
  );
  for (const page of pageSequence(state.page, totalPages)) {
    if (page === '…') {
      const ellipsis = document.createElement('span');
      ellipsis.className = 'ellipsis';
      ellipsis.textContent = '…';
      container.appendChild(ellipsis);
    } else {
      container.appendChild(
        createButton(String(page), page, {
          active: page === state.page,
          label: `第 ${page} 页`,
        })
      );
    }
  }
  container.appendChild(
    createButton('下一页', state.page + 1, {
      disabled: state.page >= totalPages,
      label: '下一页',
    })
  );
}

function createCourseCard(course) {
  const card = document.createElement('article');
  card.className = 'course-card';
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.setAttribute('aria-label', `查看 ${course.name} 的课程评价`);
  const teacher = course.teacherName || (course.instructors || []).join('、') || '教师未标注';
  const rating = course.ratingAvg === null || course.ratingAvg === undefined ? '—' : formatRating(course.ratingAvg);
  const reviewText = course.reviewCount > 0 ? `${formatNumber(course.reviewCount)} 条评价` : '暂无评价';

  card.innerHTML = `
    <div class="card-top">
      <span class="course-code">${escapeHtml(course.primaryCode || '—')}</span>
      <span class="course-credit">${escapeHtml(formatCredit(course.creditX10))} 学分</span>
    </div>
    <h3>${escapeHtml(course.name || '未命名课程')}</h3>
    <p class="course-teacher">${escapeHtml(teacher)}</p>
    <p class="course-meta">${escapeHtml(course.department || '学院未标注')}</p>
    <div class="course-card-bottom">
      <span class="rating">★ <span class="rating-value">${escapeHtml(rating)}</span></span>
      <span class="${course.reviewCount > 0 ? 'review-count' : 'no-reviews'}">${escapeHtml(reviewText)}</span>
    </div>
  `;

  const open = () => {
    location.hash = `#/course/${course.id}`;
  };
  card.addEventListener('click', open);
  card.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      open();
    }
  });
  return card;
}

function renderCourseList() {
  const grid = $('#course-grid');
  const totalPages = Math.max(1, Math.ceil(state.filtered.length / state.pageSize));
  state.page = Math.max(1, Math.min(state.page, totalPages));
  const start = (state.page - 1) * state.pageSize;
  const items = state.filtered.slice(start, start + state.pageSize);

  grid.innerHTML = '';
  if (!items.length) {
    grid.innerHTML = `
      <div class="empty-state">
        <strong>没有匹配的课程</strong>
        换一个关键词，或者放宽学院、学期和“只看有评价”的筛选条件。
      </div>
    `;
  } else {
    for (const course of items) grid.appendChild(createCourseCard(course));
  }

  const countLabel = `共 ${formatNumber(state.filtered.length)} 门课程`;
  $('#result-count').textContent = countLabel;
  renderPagination();
}

function offeringLabel(offeringId, offerings) {
  const offering = (offerings || []).find((item) => item.id === offeringId);
  if (!offering) return '';
  return [offering.termCode || offering.termName, offering.className || offering.classCode, offering.campus]
    .filter(Boolean)
    .join(' · ');
}

function reviewAuthorLabel(author) {
  if (!author) return '匿名评价';
  if (author.label) return author.label;
  if (author.username) return author.username;
  if (author.kind === 'legacy') return '历史匿名评价';
  return '匿名评价';
}

function renderRatingSummary(ratingAvg, reviewCount, distribution) {
  const rating = ratingAvg === null || ratingAvg === undefined ? null : Number(ratingAvg);
  const distributionHtml =
    Array.isArray(distribution) && distribution.length === 5
      ? `<div class="distribution">${[5, 4, 3, 2, 1]
          .map((star) => {
            const count = Number(distribution[star - 1] || 0);
            const max = Math.max(1, ...distribution.map((value) => Number(value || 0)));
            const width = Math.round((count / max) * 100);
            return `<div class="distribution-row"><span>${star} 星</span><div class="distribution-track"><div class="distribution-fill" style="width:${width}%"></div></div><span class="distribution-count">${formatNumber(count)}</span></div>`;
          })
          .join('')}</div>`
      : '';
  return `
    <div class="rating-summary">
      <div>
        <div class="rating-big">${rating === null ? '—' : formatRating(rating)}<small> / 5</small></div>
        <div class="rating-stars" aria-hidden="true">${renderStars(rating)}</div>
      </div>
      <div>
        <div class="rating-summary-text">${reviewCount > 0 ? `${formatNumber(reviewCount)} 条评价` : '暂无评分'}</div>
        ${distributionHtml}
      </div>
    </div>
  `;
}

function renderReviews(reviews, offerings) {
  if (!reviews.length) {
    return `<div class="empty-state"><strong>暂无评价</strong>这门课还没有公开评价记录。</div>`;
  }
  return reviews
    .map((review) => {
      const offering = offeringLabel(review.offeringId, offerings);
      const content = review.contentHtml || escapeHtml(review.content || '').replace(/\n/g, '<br>');
      return `
        <article class="review" id="review-${escapeHtml(review.id)}">
          <div class="review-head">
            <div class="review-author">
              <span class="review-rating" aria-label="${escapeHtml(review.rating)} 星">${'★'.repeat(Number(review.rating) || 0)}</span>
              <span>${escapeHtml(reviewAuthorLabel(review.author))}</span>
            </div>
            <span class="review-date">${escapeHtml(formatDate(review.createdAt))}</span>
          </div>
          ${offering ? `<p class="review-offering">${escapeHtml(offering)}</p>` : ''}
          <div class="review-content prose">${content}</div>
          <div class="review-footer">
            <span class="helpful">有帮助 ${formatNumber(review.helpfulCount)}</span>
            <span>点踩 ${formatNumber(review.dislikeCount)}</span>
          </div>
        </article>
      `;
    })
    .join('');
}

function renderCourseDetail(course, detail) {
  const merged = detail || { ...course, reviews: [] };
  const reviews = merged.reviews || [];
  const offerings = merged.offerings || [];
  const ratingAvg = merged.ratingAvg ?? course.ratingAvg;
  const reviewCount = merged.reviewCount ?? course.reviewCount ?? reviews.length;
  const teacher = merged.teacherName || (merged.instructors || []).join('、') || '教师未标注';
  const scopeLabels = {
    teacher: '教师维度',
    team: '教学团队',
    course: '课程维度',
  };
  const badges = [];
  if (merged.reviewScope && scopeLabels[merged.reviewScope]) {
    badges.push(`<span class="badge accent">${escapeHtml(scopeLabels[merged.reviewScope])}</span>`);
  }
  if (merged.hasDetail === false) {
    badges.push('<span class="badge">仅目录信息</span>');
  }
  if (merged.legacyNames?.length) {
    badges.push(`<span class="badge">曾用名：${escapeHtml(merged.legacyNames.join('、'))}</span>`);
  }
  if (merged.teamInstructors?.length) {
    badges.push(`<span class="badge">教学团队：${escapeHtml(merged.teamInstructors.join('、'))}</span>`);
  }

  const metaItems = [
    ['学院', merged.department || '—'],
    ['学分', formatCredit(merged.creditX10)],
    ['教师', teacher],
    ['课程代码', merged.primaryCode || '—'],
    ['评价数', formatNumber(reviewCount)],
    ['最近学期', (merged.recentTerms || []).join('、') || '—'],
  ];

  const offeringsHtml = offerings.length
    ? `
      <section class="detail-panel">
        <div class="section-heading"><h2>开课信息</h2><span>${offerings.length} 个教学班</span></div>
        <div class="offerings">
          ${offerings
            .map(
              (offering) => `
                <div class="offering">
                  <span class="offering-term">${escapeHtml(offering.termCode || offering.termName || '—')}</span>
                  <div class="offering-class">
                    <strong>${escapeHtml(offering.className || offering.classCode || '教学班')}</strong>
                    <span>${escapeHtml([offering.campus, (offering.instructors || []).join('、')].filter(Boolean).join(' · ') || '地点 / 教师未标注')}</span>
                  </div>
                  <span class="offering-rating">★ ${escapeHtml(formatRating(offering.ratingAvg))} · ${formatNumber(offering.reviewCount)} 条</span>
                </div>
              `
            )
            .join('')}
        </div>
      </section>
    `
    : '';

  $('#course-detail').innerHTML = `
    <section class="detail-panel">
      <div class="detail-header">
        <div class="detail-title-wrap">
          <span class="detail-code">${escapeHtml(merged.primaryCode || '—')}</span>
          <h1 class="detail-title">${escapeHtml(merged.name || '未命名课程')}</h1>
          <p class="detail-teacher">${escapeHtml(teacher)}</p>
          <div class="detail-badges">${badges.join('')}</div>
        </div>
        ${renderRatingSummary(ratingAvg, reviewCount, merged.ratingDistribution)}
      </div>
      <div class="detail-meta-grid">
        ${metaItems
          .map(
            ([label, value]) =>
              `<div class="detail-meta"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`
          )
          .join('')}
      </div>
    </section>
    ${offeringsHtml}
    <section class="detail-panel">
      <div class="section-heading"><h2>课程评价</h2><span>${formatNumber(reviews.length)} 条公开评价</span></div>
      <div class="review-list">${renderReviews(reviews, offerings)}</div>
    </section>
  `;
  document.title = `${merged.name || '课程'} - YourTJ 镜像站`;
}

async function showCourse(courseId, token) {
  setView('course');
  const detailContainer = $('#course-detail');
  const course = state.courses.find((item) => item.id === courseId);
  if (!course) {
    detailContainer.innerHTML = errorBox('没有找到这门课程。它可能不在当前导出的课程目录中。');
    return;
  }
  document.title = `${course.name} - YourTJ 镜像站`;

  let detail = state.courseCache.get(courseId);
  if (!detail) {
    detailContainer.innerHTML = '<div class="detail-panel"><div class="loading"><span class="spinner"></span><span>正在加载课程评价…</span></div></div>';
    try {
      const response = await fetch(`data/course-reviews/${courseId}.json`, { cache: 'no-store' });
      if (response.ok) {
        detail = await response.json();
      } else {
        detail = { ...course, reviews: [], hasDetail: false };
      }
      state.courseCache.set(courseId, detail);
    } catch {
      detail = { ...course, reviews: [], hasDetail: false };
      state.courseCache.set(courseId, detail);
    }
  }
  if (token !== state.routeToken) return;
  renderCourseDetail(course, detail);
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function buildToc(toc) {
  const tocContainer = $('#wiki-toc');
  tocContainer.innerHTML = '';
  for (const item of toc || []) {
    const link = document.createElement('a');
    link.href = `#/wiki/${encodeURIComponent(item.id)}`;
    link.textContent = item.text;
    link.className = `toc-level-${item.level}`;
    link.title = item.text;
    tocContainer.appendChild(link);
  }
}

function bindTocSearch() {
  if (state.tocSearchBound) return;
  state.tocSearchBound = true;
  const input = $('#toc-search');
  input.addEventListener('input', () => {
    const query = input.value.trim().toLowerCase();
    for (const link of $$('#wiki-toc a')) {
      link.classList.toggle('hidden-by-search', Boolean(query) && !link.textContent.toLowerCase().includes(query));
    }
  });
}

async function ensureWiki() {
  if (state.wiki) return true;
  const content = $('#wiki-content');
  content.innerHTML = '<div class="loading"><span class="spinner"></span><span>正在加载老乌龙茶…</span></div>';
  try {
    const response = await fetch('data/wiki.json', { cache: 'no-store' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    state.wiki = await response.json();
    content.innerHTML = state.wiki.contentHtml || '';
    buildToc(state.wiki.toc || []);
    bindTocSearch();
    state.wikiRendered = true;
    return true;
  } catch {
    content.innerHTML = errorBox('老乌龙茶加载失败，请检查 data/wiki.json 是否存在。');
    return false;
  }
}

async function showWiki(headingId, token) {
  setView('wiki');
  const loaded = await ensureWiki();
  if (!loaded || token !== state.routeToken) return;
  if (headingId) {
    const id = decodeURIComponent(headingId);
    const target = document.getElementById(id);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      document.title = `${target.textContent || '老乌龙茶'} - YourTJ 镜像站`;
      return;
    }
  }
  window.scrollTo({ top: 0, behavior: 'auto' });
  document.title = '老乌龙茶 - YourTJ 镜像站';
}

function handleRoute() {
  const hash = location.hash || '#/courses';
  const token = ++state.routeToken;
  if (hash.startsWith('#/course/')) {
    const id = Number(hash.slice('#/course/'.length));
    if (Number.isInteger(id) && id > 0) {
      showCourse(id, token);
      return;
    }
  }
  if (hash === '#/wiki' || hash.startsWith('#/wiki/')) {
    const headingId = hash.startsWith('#/wiki/') ? hash.slice('#/wiki/'.length) : '';
    showWiki(headingId, token);
    return;
  }
  setView('courses');
  document.title = 'YourTJ 镜像站 · 同济课程与必修课存档';
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function bindEvents() {
  $('#search-form').addEventListener('submit', (event) => {
    event.preventDefault();
    state.filters.query = $('#search-input').value;
    applyFilters();
    $('#course-grid').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  for (const button of $$('.quick-filters button[data-quick]')) {
    button.addEventListener('click', () => {
      const kind = button.dataset.quick;
      if (kind === 'rating') {
        state.filters.sort = 'rating';
        $('#sort-select').value = 'rating';
      } else if (kind === 'reviews') {
        state.filters.hasReviews = true;
        $('#reviews-only').checked = true;
      } else if (kind === 'term') {
        const term = latestTermValue();
        if (!term) return;
        state.filters.term = term;
        $('#term-filter').value = term;
      }
      applyFilters();
    });
  }
  $('#clear-filters').addEventListener('click', resetCourseFilters);
  $('#search-input').addEventListener(
    'input',
    debounce((event) => {
      state.filters.query = event.target.value;
      applyFilters();
    })
  );
  $('#department-filter').addEventListener('change', (event) => {
    state.filters.department = event.target.value;
    applyFilters();
  });
  $('#term-filter').addEventListener('change', (event) => {
    state.filters.term = event.target.value;
    applyFilters();
  });
  $('#sort-select').addEventListener('change', (event) => {
    state.filters.sort = event.target.value;
    applyFilters();
  });
  $('#reviews-only').addEventListener('change', (event) => {
    state.filters.hasReviews = event.target.checked;
    applyFilters();
  });
  $('#back-button').addEventListener('click', () => {
    location.hash = '#/courses';
  });
  window.addEventListener('hashchange', handleRoute);
}

async function init() {
  showLoading('正在加载 yourtj评价…');
  try {
    const [coursesResponse, manifestResponse] = await Promise.all([
      fetch('data/courses.json', { cache: 'no-store' }),
      fetch('data/manifest.json', { cache: 'no-store' }).catch(() => null),
    ]);
    if (!coursesResponse.ok) throw new Error('课程目录加载失败：HTTP ' + coursesResponse.status);
    state.courses = await coursesResponse.json();
    if (manifestResponse?.ok) {
      state.manifest = await manifestResponse.json();
    }
    populateFilters();
    updateStats();
    bindEvents();
    applyFilters();
    if (!location.hash) history.replaceState(null, '', '#/courses');
    handleRoute();
  } catch (error) {
    $('#course-grid').innerHTML = errorBox(error.message || '数据加载失败，请确认 data/ 目录完整。');
    $('#result-count').textContent = '加载失败';
  } finally {
    hideLoading();
  }
}

init();
