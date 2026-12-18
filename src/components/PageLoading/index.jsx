// Copyright 2021 99cloud
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import React from 'react';
import PropTypes from 'prop-types';
import CubeLoader from 'components/CubeLoader';
import styles from './index.less';

const LOADING_TEXT = 'Loading Rackspace Cloud...';
const LOADER_STYLE = { width: 52, height: 36 };

// Default: full-screen blurred backdrop with a small elevated card.
// `inline`: just the loader and text, for use inside a page area.
const PageLoading = ({ className, inline }) => {
  if (inline) {
    return (
      <div className={`${styles.inline} ${className || ''}`}>
        <CubeLoader style={LOADER_STYLE} />
        <span className={styles.text}>{LOADING_TEXT}</span>
      </div>
    );
  }
  return (
    <div className={`${styles.overlay} ${className || ''}`}>
      <div className={styles.card}>
        <CubeLoader style={LOADER_STYLE} />
        <span className={styles.text}>{LOADING_TEXT}</span>
      </div>
    </div>
  );
};

PageLoading.propTypes = {
  className: PropTypes.string,
  inline: PropTypes.bool,
};

PageLoading.defaultProps = {
  className: '',
  inline: false,
};

export default PageLoading;
