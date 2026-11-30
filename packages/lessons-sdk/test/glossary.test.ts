// 名词表和小测的数据：词不重复、指向的课都在；小测每题有 2–4 个选项、答案在范围里、带原因
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const lessons = readdirSync(new URL('lessons/', ROOT)).filter((d) => existsSync(new URL(`lessons/${d}/lesson.json`, ROOT)));

test('名词表：每个词（连同别名）只出现一次；解释不空、不太长；指向的课存在', () => {
  const { terms } = JSON.parse(read('lessons/glossary.json')), seen = new Set<string>();
  assert.ok(terms.length >= 50, '词条数：' + terms.length);
  for (const t of terms) {
    for (const w of [t.word, ...(t.also ?? [])]) { assert.ok(w.length >= 2, '词太短，容易误标：' + w); assert.ok(!seen.has(w), '重复的词：' + w); seen.add(w); }
    assert.ok(t.text.length >= 8 && t.text.length <= 90, `${t.word} 的解释长度 ${t.text.length}`);
    if (t.lesson) assert.ok(lessons.includes(t.lesson), `${t.word} 指向的课不存在：${t.lesson}`);
  }
});

test('小测：有题的课每题 2–4 个选项，答案在范围里，带原因；选项不重复', () => {
  let n = 0;
  for (const d of lessons) { const L = JSON.parse(read(`lessons/${d}/lesson.json`)); if (!L.quiz) continue; n++;
    assert.ok(L.quiz.length >= 1 && L.quiz.length <= 3, d);
    for (const q of L.quiz) { assert.ok(q.q.length > 5, d); assert.ok(q.options.length >= 2 && q.options.length <= 4, d + ' ' + q.q); assert.equal(new Set(q.options).size, q.options.length, d + ' 选项重复'); assert.ok(Number.isInteger(q.answer) && q.answer >= 0 && q.answer < q.options.length, d + ' 答案越界'); assert.ok(q.why.length > 8, d + ' 没写原因'); } }
  assert.ok(n >= 15, '有小测的课：' + n);
});
