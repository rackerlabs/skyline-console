import React from 'react';
import PropTypes from 'prop-types';
import classnames from 'classnames';
import styles from './index.less';

// Infinity-loop path (adapted from loading-ui "Infinity")
const LOOP_PATH =
  'M24.3 30C11.4 30 5 43.3 5 50s6.4 20 19.3 20c19.3 0 32.1-40 51.4-40C88.6 30 95 43.3 95 50s-6.4 20-19.3 20C56.4 70 43.6 30 24.3 30z';

const CubeLoader = ({ className, style }) => (
  <svg
    viewBox="0 23 100 54"
    fill="none"
    className={classnames(styles.loader, className)}
    style={style}
    role="img"
    aria-label="Loading"
    focusable="false"
  >
    <path className={styles.track} d={LOOP_PATH} />
    <path className={styles.runner} d={LOOP_PATH} pathLength="100" />
  </svg>
);

CubeLoader.propTypes = {
  className: PropTypes.string,
  style: PropTypes.shape({}),
};

CubeLoader.defaultProps = {
  className: '',
  style: undefined,
};

export default CubeLoader;
