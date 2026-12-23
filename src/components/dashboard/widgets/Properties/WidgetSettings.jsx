import get from 'lodash/get';
import PropTypes from 'prop-types';
import React, { useEffect, useState } from 'react';

import FormSettings from './FormSettings';

import { PropertiesApi } from '@/api/properties';

/**
 * Settings of the widget in the dialog of its container, where no record is open.
 * The forms are listed by type, so without a known type there is nothing to choose from.
 */
const WidgetSettings = ({ typeRef, config, onChangeConfig }) => {
  const [forms, setForms] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isFailed, setIsFailed] = useState(false);

  useEffect(() => {
    let isActual = true;

    if (!typeRef) {
      return undefined;
    }

    setIsLoading(true);
    setIsFailed(false);
    PropertiesApi.getFormListByType(typeRef)
      .then(response => isActual && setForms(get(response, 'records', [])))
      .catch(e => {
        console.error('[properties/WidgetSettings] failed to load forms', e);
        isActual && setIsFailed(true);
      })
      .finally(() => isActual && setIsLoading(false));

    return () => {
      isActual = false;
    };
  }, [typeRef]);

  if (!typeRef) {
    return null;
  }

  return <FormSettings forms={forms} isLoading={isLoading} isFailed={isFailed} value={config} onChange={onChangeConfig} />;
};

WidgetSettings.propTypes = {
  typeRef: PropTypes.string,
  config: PropTypes.object,
  onChangeConfig: PropTypes.func
};

export default WidgetSettings;
