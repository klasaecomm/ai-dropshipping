// Najpierw wygląd, potem uruchomienie sprzedaży.
// Brak pola oznacza historyczną budowę pełnego sklepu.
export const visualPhase=(row:{build_mode?:string;sale_stage?:string;edit_mode?:string})=>row.edit_mode==='visual'||row.build_mode==='visual_preview'||row.sale_stage==='design';
