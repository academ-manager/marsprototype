import { useSelector } from 'react-redux';

// Which status may come next (the same table as on the server, controllers/salesController.js).
export const NEXT = {
  assigned: ['not_reached', 'contact'],
  not_reached: ['not_reached', 'contact', 'winback'],
  contact: ['sold', 'not_sold'],
  not_sold: ['winback'],
  winback: ['contact'],
};

// The colour of every lead status (the colour tokens of the site, light and dark).
export const STATUS_STYLE = {
  new: 'bg-sunken text-ink-soft',
  assigned: 'bg-sunken text-ink',
  not_reached: 'bg-ochre-tint text-ochre',
  contact: 'bg-sky-tint text-sky',
  sold: 'bg-moss-tint text-moss',
  not_sold: 'bg-brick-tint text-brick',
  winback: 'bg-mars-tint text-mars-deep',
};

export const useSalesRole = () => useSelector((state) => state.auth.user?.role);
