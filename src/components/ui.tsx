import { useCallback, type ReactNode } from 'react';
import { Toast } from '@base-ui/react/toast';

/**
 * Base UI（見た目なしの部品）を使った共通部品。
 * 見た目はすべて app.css の今のクラス（.toast / .sheet / .pick-menu）で付ける。
 */

/** アプリ全体のトースト置き場。App の一番外側に置く */
export function ToastHost({ children }: { children: ReactNode }) {
  return (
    <Toast.Provider timeout={2600} limit={3}>
      {children}
      <Toast.Portal>
        <Toast.Viewport className="toast-viewport">
          <ToastList />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}

function ToastList() {
  const { toasts } = Toast.useToastManager();
  return toasts.map((t) => (
    <Toast.Root key={t.id} toast={t} className="toast" swipeDirection={['down', 'left', 'right']}>
      <Toast.Content className="toast-content">
        <Toast.Description />
      </Toast.Content>
    </Toast.Root>
  ));
}

/** 画面下に短いお知らせを出す（2.6秒で消える。スワイプでも消せる） */
export function useFlash() {
  const manager = Toast.useToastManager();
  return useCallback((m: string) => { manager.add({ description: m }); }, [manager]);
}
