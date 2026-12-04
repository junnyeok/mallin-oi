import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { appendCalendarDayMemo } from '../assets/js/modules/calendar-day-memo.js';

function createCalendarBadgeRenderer(type) {
  const source = readFileSync(new URL(`../assets/js/modules/${type}-calendar.js`, import.meta.url), 'utf8');
  const getFunction = (name) => source.match(new RegExp(`^function ${name}\\([\\s\\S]*?^}`, 'm'))[0];
  const functions = ['appendTypeBadges'];
  if (type === 'work') functions.push('makeEl');
  if (type === 'event') functions.push('getTodoDisplayText');

  const document = {
    createElement() {
      return {
        children: [],
        ownerDocument: document,
        classList: { add() {} },
        style: { setProperty() {} },
        append(...children) { this.children.push(...children); },
      };
    },
  };
  const render = runInNewContext(`${functions.map(getFunction).join('\n')}\nappendTypeBadges`, {
    document,
    appendCalendarDayMemo,
    getCategoryByTodo: (todo) => ({ name: todo.text, color: '#ffffff' }),
    getCategoryTextColor: () => '#000000',
  });

  return (schedules) => {
    const cell = document.createElement();
    render(cell, schedules);
    return cell.children[0]?.children ?? [];
  };
}

for (const type of ['study', 'work', 'event']) {
  test(`${type} 달력에 일정이 한 건일 때만 일정 바로 아래 메모가 보인다`, () => {
    const render = createCalendarBadgeRenderer(type);
    const schedule = { text: '일정 제목', memo: '  준비물 <연필>  ' };

    assert.deepEqual(render([schedule]).map(({ className, textContent }) => [className, textContent]), [
      [`${type}-calendar-day__badge`, '일정 제목'],
      ['calendar-day-memo', '준비물 <연필>'],
    ]);
    assert.deepEqual(render([schedule, { text: '다음 일정' }]).map(({ textContent }) => textContent), [
      '일정 제목', '다음 일정',
    ]);
    assert.deepEqual(render([{ text: '메모 없는 일정', memo: ' ' }]).map(({ textContent }) => textContent), ['메모 없는 일정']);
    assert.deepEqual(render([]), []);
  });
}

test('예전에 저장한 업무 메모도 일정이 한 건일 때 표시한다', () => {
  const render = createCalendarBadgeRenderer('work');
  assert.equal(render([{ text: '비번', note: '경호근무' }])[1].textContent, '경호근무');
});
