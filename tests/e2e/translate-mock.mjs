// 句子翻译出题 / 批改的模拟回复（e2e 和单元测试共用）。
let seq = 0;

export const mockTransGen = (prompt) => {
  const head = /【翻译出题】(中译西|西译中) · (专四|专八) · (\d+) 句/.exec(prompt);
  if (!head) return '';
  const zhes = head[1] === '中译西';
  const given = prompt.includes('原句一字不改') ? [...prompt.matchAll(/^\d+\. (.+)$/gm)].map((m) => m[1]).filter((s) => !/[一-鿿]/.test(s)) : null;
  const n = given ? given.length : Number(head[3]);
  const out = [];
  for (let k = 0; k < n; k++) {
    seq++;
    if (zhes) {
      out.push({
        src: `要不是你昨天提醒我，我早就把第${seq}件事忘得一干二净了。`,
        ref: `Si no me lo hubieras recordado ayer, ya me habría olvidado por completo del asunto ${seq}.`,
        alt: `De no habérmelo recordado ayer, ya me habría olvidado del asunto ${seq}.`,
        points: [
          { k: 'si + 虚拟式过去完成：si no me lo hubieras recordado', hint: '“要不是……”的条件句' },
          { k: '复合条件式：ya me habría olvidado', hint: '主句的时态' },
          { k: 'olvidarse de：me habría olvidado del asunto', hint: '“忘了”的代词式' },
        ],
        topic: '条件句',
      });
    } else {
      const src = given ? given[k] : `No es que no quiera ayudarte con el proyecto ${seq}, sino que ahora mismo no puedo.`;
      out.push({
        src,
        ref: given ? `（参考译文 ${seq}）这句话的中文意思。` : `不是我不想帮你做第${seq}个项目，而是我现在实在抽不开身。`,
        alt: '',
        points: [
          { k: 'No es que + 虚拟式 → “不是……而是……”', hint: 'No es que … sino que' },
          { k: 'ahora mismo → 此刻、现在实在', hint: 'ahora mismo' },
        ],
        topic: given ? '长句拆分' : '常用句型',
      });
    }
  }
  return out.map((o) => JSON.stringify(o)).join('\n');
};

export const mockTransGrade = (prompt) => {
  const answer = /学生译文：(.*)/.exec(prompt)?.[1] || '';
  const n = (prompt.split('【批改】')[0].split('要点：')[1] || '').split('\n').filter((l) => /^\d+\. /.test(l)).length;
  const good = /hubieras/.test(answer) && /habría/.test(answer);
  const half = /hubieras/.test(answer) || /不是/.test(answer);
  const points = Array.from({ length: n }, (_, i) => ({ ok: good || (half && i === 0), note: good || (half && i === 0) ? '做到了。' : '没有用到这个结构。' }));
  const ref = /参考译文：(.*)/.exec(prompt)?.[1] || answer;
  return JSON.stringify({
    points,
    errors: good ? [] : [{ wrong: answer.split(' ').slice(-2).join(' '), right: '…', why: '时态不对。' }],
    corrected: good ? answer : half ? answer.replace(/recordabas/, 'hubieras recordado').replace(/olvidaría/, 'me habría olvidado de') : ref,
    score: good ? 9.5 : half ? 6 : 3,
    comment: good ? '很好，条件句的时态配合完全正确。' : '条件句里要用虚拟式过去完成时，主句用复合条件式。',
    // 课内翻译：用了和课本不同、但也对的说法
    ...(/课内翻译/.test(prompt) ? { variants: /recogerte/.test(answer) ? [{ yours: 'recogerte', book: 'buscarte' }] : [] } : {}),
  });
};
