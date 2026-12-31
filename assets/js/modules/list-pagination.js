export const PAGES_PER_GROUP = 5;

export function renderListPagination(nav, {
  page,
  totalPages,
  onPageChange,
  hrefForPage,
  disabled = false,
}) {
  nav.hidden = totalPages <= 1;
  if (nav.hidden) {
    nav.replaceChildren();
    return;
  }

  // The previous group's last page and the next group's first page match All Posts.
  const currentPage = Math.max(1, Math.min(page, totalPages));
  const start = Math.floor((currentPage - 1) / PAGES_PER_GROUP) * PAGES_PER_GROUP + 1;
  const end = Math.min(start + PAGES_PER_GROUP - 1, totalPages);
  const doc = nav.ownerDocument;

  function createControl(label, target, ariaLabel, unavailable = false) {
    const isDisabled = disabled || unavailable;
    const control = doc.createElement(hrefForPage && !isDisabled ? 'a' : 'button');
    control.className = 'list-pagination__button';
    control.textContent = label;
    control.setAttribute('aria-label', ariaLabel);

    if (control.tagName === 'A') {
      control.href = hrefForPage(target);
    } else {
      control.type = 'button';
      control.disabled = isDisabled;
      if (!isDisabled && target !== page) {
        control.addEventListener('click', () => onPageChange(target));
      }
    }
    if (target === page) control.setAttribute('aria-current', 'page');
    return control;
  }

  const pages = doc.createElement('div');
  pages.className = 'list-pagination__pages';
  for (let number = start; number <= end; number += 1) {
    pages.append(createControl(String(number), number, `${number}페이지로 이동`));
  }

  nav.replaceChildren(
    createControl('←', start - 1, '이전 5개 페이지', start === 1),
    pages,
    createControl('→', end + 1, '다음 5개 페이지', end === totalPages),
  );
}
