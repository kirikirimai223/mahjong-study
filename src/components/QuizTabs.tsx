// 「何切る」の中の切り替え：問題集とデュプリケート
import { NavLink } from 'react-router-dom';

export function QuizTabs() {
  return (
    <nav className="quiz-tabs" aria-label="練習の種類">
      <NavLink to="/quiz" end>問題集</NavLink>
      <NavLink to="/quiz/duplicate">デュプリケート</NavLink>
    </nav>
  );
}
