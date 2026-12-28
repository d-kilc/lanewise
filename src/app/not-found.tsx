import Link from 'next/link';
import styles from './lost.module.css';

export default function NotFound() {
  return (
    <main className={styles.lost}>
      <h1>There is no page here</h1>
      <p>The link may be old or mistyped. Rides are planned on the main page.</p>
      <Link href="/" className={styles.go}>
        Plan a ride
      </Link>
    </main>
  );
}
