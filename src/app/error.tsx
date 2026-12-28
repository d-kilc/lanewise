'use client';

import { keepCurrent } from '../saved/current';
import styles from './lost.module.css';

/** Shown if the page itself breaks. */
export default function PageError() {
  const startAgain = () => {
    // The ride on screen comes back after a reload, so if it caused this, it would again.
    keepCurrent(null);
    window.location.reload();
  };
  return (
    <main className={styles.lost}>
      <h1>Something broke on this page</h1>
      <p>That is a fault in Lanewise, not something you did. Your saved rides are safe in this browser.</p>
      <button type="button" className={styles.go} onClick={startAgain}>
        Start again
      </button>
    </main>
  );
}
