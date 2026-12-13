// 「ファイルを選ぶ ▾」のメニュー（Base UI Menu：外側タップ・Esc で閉じる、キーボード操作、画面端で位置を調整）
import { Menu } from '@base-ui/react/menu';

export default function FilePickMenu({ label, disabled, onFile, onDrive }: { label: string; disabled: boolean; onFile: () => void; onDrive: () => void }) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger className="pick-btn" disabled={disabled}>{label}<span aria-hidden> ▾</span></Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="pick-pos" side="bottom" align="start" sideOffset={6} collisionPadding={8}>
          <Menu.Popup className="pick-menu">
            <Menu.Item className="pick-file" onClick={onFile}><span aria-hidden>📄</span>ファイルから選ぶ</Menu.Item>
            <Menu.Item className="drive-btn" onClick={onDrive}><span aria-hidden>☁️</span>Googleドライブから選ぶ</Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
