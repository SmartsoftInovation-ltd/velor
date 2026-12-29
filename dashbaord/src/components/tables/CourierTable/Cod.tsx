import { taka } from "../OrderTable/orderMeta";

/** Cash to collect: whole taka, or a dash when the order carries none. */
const Cod = ({ value }: { value: number | null }) =>
  value == null ? <span className="text-gray-400">—</span> : <>{taka(Math.round(value))}</>;

export default Cod;
