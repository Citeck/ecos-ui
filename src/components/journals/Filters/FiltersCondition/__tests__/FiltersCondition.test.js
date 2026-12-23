import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

import FiltersCondition from '../FiltersCondition';

const CONDITIONS = [
  { value: 'and', label: 'And' },
  { value: 'or', label: 'Or' }
];

describe('FiltersCondition', () => {
  it('hands over the new condition at once, so that saving right after the click does not lose it', () => {
    const onClick = jest.fn();
    render(<FiltersCondition index={1} condition="and" conditions={CONDITIONS} onClick={onClick} />);

    fireEvent.click(screen.getByText('And'));

    expect(screen.getByText('Or')).toBeInTheDocument();
    expect(onClick).toHaveBeenCalledWith({ condition: 'or', index: 1 });
  });
});
