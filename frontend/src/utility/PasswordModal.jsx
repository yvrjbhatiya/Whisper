import Modal, { fieldClass, primaryBtn, ghostBtn } from "./Modal";

function PasswordModal({ password, setPassword, onJoin, onClose }) {
  return (
    <Modal title="Private group" subtitle="Enter the group password." onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); onJoin(); }}>
        <input
          type="password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Group password"
          aria-label="Group password"
          className={fieldClass}
        />
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={ghostBtn}>Cancel</button>
          <button type="submit" disabled={!password.trim()} className={primaryBtn}>Join group</button>
        </div>
      </form>
    </Modal>
  );
}

export default PasswordModal;
