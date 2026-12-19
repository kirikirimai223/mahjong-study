// ホームの下：はじめての人向けの「使う順番」3ステップ
import { Link } from 'react-router-dom';
import { IconChevron } from './icons';

const STEPS = [
  { n: 1, title: '記録する', when: '勉強会の日', text: '勉強会をつくって、局を入力するか天鳳の牌譜を取り込みます。', links: [{ to: '/sessions', label: '勉強会へ' }] },
  { n: 2, title: '振り返る', when: '対局のあと', text: 'NAGA・極雀・Miai・epsilon の解析を取り込み、AIと分かれた打牌をみんなで話し合います。', links: [{ to: '/players', label: '成績を見る' }] },
  { n: 3, title: '身につける', when: '次の勉強会まで', text: '宿題と何切るで、間違えた場面をくり返し練習します。', links: [{ to: '/homework', label: '宿題' }, { to: '/quiz', label: '何切る' }] },
];

export function StartSteps() {
  return (
    <section className="card steps" aria-label="使う順番">
      <b className="steps-title">迷ったら、この順番で</b>
      <ol>
        {STEPS.map((s) => (
          <li key={s.n}>
            <span className="step-n num" aria-hidden="true">{s.n}</span>
            <div className="grow">
              <small className="quiet">{s.when}</small>
              <b>{s.title}</b>
              <p className="quiet">{s.text}</p>
              <span className="step-links">
                {s.links.map((l) => <Link key={l.to} to={l.to}>{l.label}<IconChevron size={14} /></Link>)}
              </span>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
