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

import React, { Suspense } from 'react';
import ReactDOM from 'react-dom';
import { createBrowserHistory } from 'history';
import { syncHistoryWithStore } from 'mobx-react-router';
import { ConfigProvider, Spin } from 'antd';
import globalRootStore from 'stores/root';
import PageLoading from 'components/PageLoading';
import CubeLoader from 'components/CubeLoader';
import metricDict from 'resources/prometheus/metricDict';
import variables from 'styles/variables.less';
import zhCN from 'antd/es/locale/zh_CN';
import enUS from 'antd/es/locale/en_US';
import koKR from 'antd/es/locale/ko_KR';
import trTR from 'antd/es/locale/tr_TR';
import ruRU from 'antd/es/locale/ru_RU';
import i18n from './i18n';
import App from './App';

window.t = i18n.t;
window.METRICDICT = metricDict;
window.globalCSS = variables;

const store = globalRootStore;
const browserHistory = createBrowserHistory();
const history = syncHistoryWithStore(browserHistory, store.routing);

const antdLanguageMap = {
  en: enUS,
  'zh-hans': zhCN,
  'ko-kr': koKR,
  'tr-tr': trTR,
  ru: ruRU,
};

const getAntdLocale = (locale) => {
  const lang = locale || i18n.getLocale();
  return antdLanguageMap[lang] || enUS;
};

const localeProvider = getAntdLocale(i18n.getLocale());
if (process.env.NODE_ENV === 'development') {
  window.addEventListener(
    'error',
    (event) => {
      if (event?.message?.includes('ResizeObserver loop')) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true
  );
}

Spin.setDefaultIndicator(<CubeLoader />);

const render = (component) => {
  ReactDOM.render(
    <Suspense fallback={<PageLoading inline className="sl-page-loading" />}>
      {/* <>{component}</> */}
      <ConfigProvider locale={localeProvider}>{component}</ConfigProvider>
    </Suspense>,
    document.getElementById('app')
  );
};

const getUser = async (callback) => {
  // eslint-disable-next-line no-console
  console.log('[boot] login markers in localStorage', {
    is_federation_login: localStorage.getItem('is_federation_login'),
    federation_keystone_base: localStorage.getItem('federation_keystone_base'),
    origin: window.location.origin,
    pathname: window.location.pathname,
  });
  const currentPath = window.location.pathname;
  if (currentPath.indexOf('/login') < 0) {
    try {
      await store.getUserProfileAndPolicy();
    } catch (e) {
      // eslint-disable-next-line no-console
      console.log(e);
      store.goToLoginPage(currentPath);
    } finally {
      callback && callback();
    }

    return;
  }
  callback && callback();
};
// Show the loader immediately instead of a blank page while the user profile loads
ReactDOM.render(
  <PageLoading className="sl-page-loading" />,
  document.getElementById('app')
);

getUser(() => {
  render(<App rootStore={store} history={history} />);
});
