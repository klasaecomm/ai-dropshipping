package dev.aidropshipping.metaadsexchange.automation.domain;

public enum RuleAction {
    KEEP,
    INCREASE_BUDGET,
    CUT_BUDGET,
    PAUSE_AD_SET,
    SCALE_WINNER,
    EXPAND_COUNTRIES,
    ROTATE_CREATIVE,
    ALERT,
    STOP_LOSS,
    /** Pauza pojedynczej reklamy — źródło zewnętrzne (opinia AI), nie silnik reguł. */
    PAUSE_AD
}
