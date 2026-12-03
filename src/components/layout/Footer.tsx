import Link from 'next/link';
import styles from './Footer.module.scss';

export default function Footer() {
  return (
    <>
      <footer className={styles.footer}>
        <p>
          <Link href="/guide" className={styles.link}>데이터 기준 · FAQ</Link>
        </p>
        <p>© {new Date().getFullYear()} <span>Juyeon Lee</span>. All rights reserved.</p>
      </footer>
    </>
  );
}
