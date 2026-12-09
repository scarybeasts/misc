"use strict";

class MODProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.port.onmessage = this.handleMessage.bind(this);

    // Song data.
    this.samples = new Array(32);
    for (let i = 0; i < 32; ++i) {
      this.samples[i] = null;
    }
    this.num_patterns = 0;
    this.num_positions = 0;
    this.patterns = new Array(256);
    for (let i = 0; i < 256; ++i) {
      this.patterns[i] = null;
    }
    this.positions = new Uint8Array(256);

    // State the main page can configure.
    this.is_channel_playing = new Uint8Array(4);
    for (let i = 0; i < 4; ++i) {
      this.is_channel_playing[i] = 1;
    }
    // Matches the TDM checkboxes' initial state in the HTML.
    this.is_channel_tdm = new Uint8Array(4);
    this.is_channel_tdm[2] = 1;
    this.is_channel_tdm[3] = 1;
    this.tdm_boost_mod = 1.0;
    this.tdm_boost_sn = 0;
    this.sample_half_res = new Array(32);
    this.sample_flip = new Array(32);
    this.sample_gain = new Array(32);
    this.sample_offset = new Array(32);
    this.sample_effect = new Array(32);
    this.do_volumes = false;
    this.do_vibrato = false;
    this.do_slides = false;
    this.do_cuts = false;
    this.do_finetune = false;
    // Matches the "Apply gains" checkbox's initial state in the HTML.
    this.do_gains = true;

    // Play state.
    this.is_amiga = true;
    this.beeb_channels = 0;
    this.beeb_merged_gain = 0.0;
    this.beeb_offset = 0;
    this.beeb_num_sn_write_slots = 0;
    this.beeb_output_divider = 0.0;
    this.beeb_sn_period = new Uint16Array(4);
    // How many 4us SN ticks each SN channel's carrier is delayed by at the
    // start of play. 0 for all channels is the original alignment.
    this.beeb_sn_carrier_start = new Uint16Array(4);

    this.is_playing = false;
    this.rate = sampleRate;
    this.mod_position = 0;
    this.mod_pattern_index = 0;
    this.mod_pattern = null;
    this.mod_row_index = 0;
    this.mod_speed = 0;
    this.mod_sample = new Array(4);
    this.mod_sample_binary = new Array(4);
    this.mod_sample_end = new Uint16Array(4);
    this.mod_sample_repeat_start = new Uint16Array(4);
    this.mod_sample_repeat_length = new Uint16Array(4);
    this.mod_sample_index = new Int32Array(4);
    this.mod_sample_half_res = new Uint8Array(4);
    this.mod_sample_flip = new Uint8Array(4);
    this.mod_gain = new Float64Array(4);
    this.mod_offset = new Int32Array(4);
    this.mod_sample_effect_table = new Array(4);
    this.mod_period = new Uint16Array(4);
    this.mod_output_period = new Uint16Array(4);
    this.mod_vibrato = new Uint8Array(4);
    this.mod_vibrato_speed = new Uint8Array(4);
    this.mod_vibrato_depth = new Uint8Array(4);
    this.mod_vibrato_pos = new Uint8Array(4);
    this.mod_volume = new Uint16Array(4);
    this.mod_portamento = new Int16Array(4);
    this.mod_last_portamento = new Int16Array(4);
    this.mod_last_sample_offset = new Uint8Array(4);
    // The tick in this row to cut the note at (ECx), or -1 for none.
    this.mod_note_cut_tick = new Int8Array(4);
    this.mod_last_note_period = new Uint16Array(4);
    this.mod_portamento_target = new Uint16Array(4);
    this.mod_volume_slide = new Int8Array(4);
    this.mod_arp_base_note = new Int8Array(4);
    this.mod_arp_note2 = new Int8Array(4);
    this.mod_arp_note3 = new Int8Array(4);
    // The channel's finetune, 0 to 15 (8 to 15 are -8 to -1): set by a
    // sample number in the row, or by E5x with a note.
    this.mod_finetune = new Uint8Array(4);
    // Floats: the sample value after the transforms that apply in every
    // mode. Each mode does its own volume, rounding and clipping.
    this.s8_outputs = new Float64Array(4);
    for (let i = 0; i < 4; ++i) {
      this.mod_sample[i] = null;
      this.mod_sample_binary[i] = null;
      this.mod_sample_effect_table[i] = null;
    }

    this.host_samples_per_tick = 0;
    this.host_samples_counter = 0;
    this.mod_ticks_counter = 0;

    // Use sample 0, which isn't a valid MOD sample number, to point to a
    // silent sample. This enables a more streamlined play path without so
    // many checks and branches.
    const sample0 = new Object();
    sample0.binary = new Uint8Array(65535);
    sample0.name = "[internal silence]";
    sample0.volume = 64;
    sample0.repeat_start = 0;
    sample0.repeat_length = 65535;
    // Silent, so any finetune will do.
    sample0.finetune = 0;
    this.samples[0] = sample0;

    // ProTracker 2.3's period table: 16 rows of 37 (36 notes and a 0), one
    // per finetune, finetune 0 first, then +1
    // to +7, then -8 to -1. Copied from pt2-clone's pt2_tables.c. The rows
    // are rounded by hand in places, so they can't be computed exactly.
    this.pt_periods = new Uint16Array(
        [
         // Finetune 0.
         856,808,762,720,678,640,604,570,538,508,480,453,
         428,404,381,360,339,320,302,285,269,254,240,226,
         214,202,190,180,170,160,151,143,135,127,120,113,0,
         // Finetune +1.
         850,802,757,715,674,637,601,567,535,505,477,450,
         425,401,379,357,337,318,300,284,268,253,239,225,
         213,201,189,179,169,159,150,142,134,126,119,113,0,
         // Finetune +2.
         844,796,752,709,670,632,597,563,532,502,474,447,
         422,398,376,355,335,316,298,282,266,251,237,224,
         211,199,188,177,167,158,149,141,133,125,118,112,0,
         // Finetune +3.
         838,791,746,704,665,628,592,559,528,498,470,444,
         419,395,373,352,332,314,296,280,264,249,235,222,
         209,198,187,176,166,157,148,140,132,125,118,111,0,
         // Finetune +4.
         832,785,741,699,660,623,588,555,524,495,467,441,
         416,392,370,350,330,312,294,278,262,247,233,220,
         208,196,185,175,165,156,147,139,131,124,117,110,0,
         // Finetune +5.
         826,779,736,694,655,619,584,551,520,491,463,437,
         413,390,368,347,328,309,292,276,260,245,232,219,
         206,195,184,174,164,155,146,138,130,123,116,109,0,
         // Finetune +6.
         820,774,730,689,651,614,580,547,516,487,460,434,
         410,387,365,345,325,307,290,274,258,244,230,217,
         205,193,183,172,163,154,145,137,129,122,115,109,0,
         // Finetune +7.
         814,768,725,684,646,610,575,543,513,484,457,431,
         407,384,363,342,323,305,288,272,256,242,228,216,
         204,192,181,171,161,152,144,136,128,121,114,108,0,
         // Finetune -8.
         907,856,808,762,720,678,640,604,570,538,508,480,
         453,428,404,381,360,339,320,302,285,269,254,240,
         226,214,202,190,180,170,160,151,143,135,127,120,0,
         // Finetune -7.
         900,850,802,757,715,675,636,601,567,535,505,477,
         450,425,401,379,357,337,318,300,284,268,253,238,
         225,212,200,189,179,169,159,150,142,134,126,119,0,
         // Finetune -6.
         894,844,796,752,709,670,632,597,563,532,502,474,
         447,422,398,376,355,335,316,298,282,266,251,237,
         223,211,199,188,177,167,158,149,141,133,125,118,0,
         // Finetune -5.
         887,838,791,746,704,665,628,592,559,528,498,470,
         444,419,395,373,352,332,314,296,280,264,249,235,
         222,209,198,187,176,166,157,148,140,132,125,118,0,
         // Finetune -4.
         881,832,785,741,699,660,623,588,555,524,494,467,
         441,416,392,370,350,330,312,294,278,262,247,233,
         220,208,196,185,175,165,156,147,139,131,123,117,0,
         // Finetune -3.
         875,826,779,736,694,655,619,584,551,520,491,463,
         437,413,390,368,347,328,309,292,276,260,245,232,
         219,206,195,184,174,164,155,146,138,130,123,116,0,
         // Finetune -2.
         868,820,774,730,689,651,614,580,547,516,487,460,
         434,410,387,365,345,325,307,290,274,258,244,230,
         217,205,193,183,172,163,154,145,137,129,122,115,0,
         // Finetune -1.
         862,814,768,725,684,646,610,575,543,513,484,457,
         431,407,384,363,342,323,305,288,272,256,242,228,
         216,203,192,181,171,161,152,144,136,128,121,114,0,
         // Padding: what ProTracker reads past the end (the arpeggio on
         // finetune -1 can).
         774,1800,2314,3087,4113,4627,5400,6426,6940,7713,8739,9253,24625,12851,13365
        ]);
    // Note (C-1, C#-1, D-1, ... etc.) to period mapping: finetune 0's row.
    this.note_to_period = this.pt_periods.subarray(0, 36);
    this.effects_tables = new Array();
    // ProTracker's vibrato sine table: half a cycle, peaking at 255.
    this.vibrato_sine = new Uint8Array(
        [  0, 24, 49, 74, 97,120,141,161,180,197,212,224,235,244,250,253,
         255,253,250,244,235,224,212,197,180,161,141,120, 97, 74, 49, 24]);

    this.setupEffects();
    this.setupAmiga();
    this.setupBeeb();

    this.handleStop();

    console.log("AudioWorklet rate: " + sampleRate);
  }

  setupEffects() {
    this.effects_tables[0] = null;

    const gain_effect_2x = new Int8Array(256);
    for (let i = 0; i < 256; ++i) {
      let value = (i - 128);
      value = this.effectGain(value, 2);
      gain_effect_2x[i] = value;
    }
    this.effects_tables[1] = gain_effect_2x;

    const gain_effect_4x = new Int8Array(256);
    for (let i = 0; i < 256; ++i) {
      let value = (i - 128);
      value = this.effectGain(value, 4);
      gain_effect_4x[i] = value;
    }
    this.effects_tables[2] = gain_effect_4x;

    const negative_effect = new Int8Array(256);
    for (let i = 0; i < 256; ++i) {
      let value = (i - 128);
      value = Math.abs(value);
      value *= -1;
      negative_effect[i] = value;
    }
    this.effects_tables[3] = negative_effect;

    const boost_effect = new Int8Array(256);
    for (let i = 0; i < 256; ++i) {
      let value = (i - 128);
      let sign = Math.sign(value);
      let abs = Math.abs(value);
      let mag = Math.pow(abs, 0.5);
      value = (mag / Math.pow(128, 0.5));
      value *= 128;
      value *= sign;
      value = Math.round(value);
      boost_effect[i] = value;
    }
    this.effects_tables[4] = boost_effect;
  }

  effectGain(value, gain) {
    value *= gain;
    if (value > 127) {
      value = 127;
    } else if (value < -128) {
      value = -128;
    }
    return value;
  }

  setupAmiga() {
    this.amiga_counters = new Float32Array(4);

    // This is the rate of "period" ticks that are used to represent note
    // frequencies in a MOD file.
    // See:
    // https://forum.amiga.org/index.php?topic=62974.0
    // This gives playback rates of MOD notes:
    // C-1  =   4143Hz  (period 856) (lowest)
    // C-2  =   8287Hz  (period 428)
    // C-3  =  16574Hz  (period 214)
    // B-3  =  31377Hz  (period 113) (highest)
    const amiga_clocks = (28375160.0 / 8.0);
    const amiga_clocks_per_host_sample = (amiga_clocks / this.rate);
    this.amiga_clocks_per_host_sample = amiga_clocks_per_host_sample;
  }

  setupBeeb() {
    // Calculated tables.
    this.beeb_period_advances_7k = new Uint16Array(1024);
    this.beeb_period_advances_10k = new Uint16Array(1024);
    this.beeb_period_advances_12k = new Uint16Array(1024);
    this.beeb_period_advances_13k = new Uint16Array(1024);
    this.beeb_period_advances_15k = new Uint16Array(1024);
    this.beeb_period_advances_17k = new Uint16Array(1024);
    this.beeb_period_advances_20k = new Uint16Array(1024);
    this.beeb_sn_vol_to_output = new Float64Array(16);
    this.beeb_u8_to_sn_vol = new Uint8Array(256);
    this.beeb_u8_to_sn_vol_pair1 = new Int8Array(256);
    this.beeb_u8_to_sn_vol_pair2 = new Int8Array(256);
    this.beeb_u8_to_sn_vol_trio1 = new Int8Array(256);
    this.beeb_u8_to_sn_vol_trio2 = new Int8Array(256);
    this.beeb_u8_to_sn_vol_trio3 = new Int8Array(256);

    // Player state.
    this.beeb_sn_is_highs = new Uint8Array(4);
    this.beeb_sn_vols = new Uint8Array(4);
    this.beeb_sn_counters = new Uint16Array(4);
    this.beeb_mod_sample_subindexes = new Uint8Array(4);
    this.beeb_channel_advances_lo = new Uint8Array(4);
    this.beeb_channel_advances_hi = new Uint8Array(4);
    this.beeb_samples_total = 0;
    this.beeb_period_advances = this.beeb_period_advances_7k;
    // For the TDM scheme: the MOD channels in the order TDM 1st, TDM 2nd,
    // separate 1st, separate 2nd.
    this.beeb_tdm_order = new Uint8Array(4);
    this.updateTDMOrder();

    // Build the mapping of the beeb's 16 output levels to a u8 value.
    const beeb_sn_volume_exponent = -0.1;
    for (let i = 0; i < 15; ++i) {
      const exponent = (i * beeb_sn_volume_exponent);
      const float_value = Math.pow(10.0, exponent);
      this.beeb_sn_vol_to_output[i] = float_value;
    }
    this.beeb_sn_vol_to_output[0xF] = 0.0;

    // Build the mapping of requested sample u8 output level to available
    // SN volume level.
    // NOTE: there's room for more experimentation with this mapping to see
    // if there's any tricks to get it to sound better.
    let current_vol = 0x10;
    let next_target = 0;
    for (let i = 0; i < 256; ++i) {
      if (i == next_target) {
        current_vol--;
console.log(i + ": " + current_vol);
        const this_level =
            Math.round(this.beeb_sn_vol_to_output[current_vol] * 255);
        const next_level =
            Math.round(this.beeb_sn_vol_to_output[current_vol - 1] * 255);
        next_target = Math.round((this_level + next_level) / 2);
      }
      this.beeb_u8_to_sn_vol[i] = current_vol;
    }

    // Build the mapping of requested output level to 2 merged channels.
    for (let i = 0; i < 256; ++i) {
      this.beeb_u8_to_sn_vol_pair1[i] = -1;
      this.beeb_u8_to_sn_vol_pair2[i] = -1;
    }
    for (let i = 0; i < 16; ++i) {
      for (let j = 0; j < 16; ++j) {
        // Individual channel outputs must be similar to one another,
        // otherwise there's wild hiss and crackle.
        if (j < i) continue;
        if (j > (i + 1)) continue;
        // Range is 0.0 to 2.0.
        const output =
            (this.beeb_sn_vol_to_output[i] + this.beeb_sn_vol_to_output[j]);
        const u8_output = Math.round(output / 2.0 * 255.0);
        this.beeb_u8_to_sn_vol_pair1[u8_output] = i;
        this.beeb_u8_to_sn_vol_pair2[u8_output] = j;
      }
    }
    let current_vol1 = -1;
    let current_vol2 = -1;
    let current_vol3 = -1;
    let unique_values = 0;
    for (let i = 0; i < 256; ++i) {
      if (this.beeb_u8_to_sn_vol_pair1[i] != -1) {
        unique_values++;
        current_vol1 = this.beeb_u8_to_sn_vol_pair1[i];
        current_vol2 = this.beeb_u8_to_sn_vol_pair2[i];
console.log(i + ": " + current_vol1 + ", " + current_vol2);
      }
      this.beeb_u8_to_sn_vol_pair1[i] = current_vol1;
      this.beeb_u8_to_sn_vol_pair2[i] = current_vol2;
    }
console.log("unique values: " + unique_values);

    // Build the mapping of requested output level to 3 merged channels.
    // The default matches the "within1" radio button's initial state.
    this.setupBeebOdometerTables();
    this.setupBeebTrioWithin(1);

    // Build the mapping of MOD volume to the beeb players' volume levels.
    // A level is how many SN volume stops (2dB each) quieter than volume 64
    // the volume is, rounded. The beeb players have levels 0 to 9, and
    // mute anything quieter (below about -19dB). Mute is level 15.
    // See level_of() in the p15k4v converter.
    this.beeb_volume_to_level = new Uint8Array(65);
    this.beeb_volume_to_level[0] = 15;
    for (let i = 1; i <= 64; ++i) {
      const db = (-20 * Math.log10(i / 64));
      let level = Math.round(db / 2);
      if (level > 9) {
        level = 15;
      }
      this.beeb_volume_to_level[i] = level;
    }

    // Build the mapping of MOD periods to beeb advance increments.
    this.setupBeebAdvances(this.beeb_period_advances_7k, 256);
    this.setupBeebAdvances(this.beeb_period_advances_10k, 192);
    this.setupBeebAdvances(this.beeb_period_advances_12k, 160);
    this.setupBeebAdvances(this.beeb_period_advances_13k, 144);
    this.setupBeebAdvances(this.beeb_period_advances_15k, 128);
    this.setupBeebAdvances(this.beeb_period_advances_17k, 112);
    this.setupBeebAdvances(this.beeb_period_advances_20k, 96);

    this.resetBeeb();
  }

  setupBeebAdvances(array, beeb_cycles) {
    const amiga_clocks = (28375160.0 / 8.0);
    const beeb_freq = (2000000 / beeb_cycles);
    // Finetune takes periods from 108 (B-3, finetune +7) to 907 (C-1,
    // finetune -8), and vibrato can go about 30 beyond those. Periods
    // outside 113 to 856 used to get an advance of 0, which stalls the
    // channel.
    for (let i = 64; i <= 1023; ++i) {
      const freq = (amiga_clocks / i);
      const advance_float = ((freq * 256) / beeb_freq);
      const advance = Math.round(advance_float);
      array[i] = advance;
    }
  }

  setupBeebTrioWithin(spread) {
    // The 3 merged channels' levels, loudest first (SN channel 1 gets the
    // loudest), are all within "spread" volume stops of one another. Each
    // u8 output level uses the triple whose output is nearest to it.
    // A spread of 15 means any triple, which gives the most different output
    // levels but no regard for switching noise.
    for (let u8 = 0; u8 < 256; ++u8) {
      let best_error = 1000.0;
      for (let i = 0; i < 16; ++i) {
        for (let j = 0; j < 16; ++j) {
          for (let k = 0; k < 16; ++k) {
            if (j < i) continue;
            if (k < j) continue;
            if (k > (i + spread)) continue;
            // Range is 0.0 to 3.0.
            const output =
                (this.beeb_sn_vol_to_output[i] +
                 this.beeb_sn_vol_to_output[j] +
                 this.beeb_sn_vol_to_output[k]);
            const u8_output = (output / 3.0 * 255.0);
            const error = Math.abs(u8_output - u8);
            if (error < best_error) {
              best_error = error;
              this.beeb_u8_to_sn_vol_trio1[u8] = i;
              this.beeb_u8_to_sn_vol_trio2[u8] = j;
              this.beeb_u8_to_sn_vol_trio3[u8] = k;
            }
          }
        }
      }
    }
  }

  setupBeebTrioFromTable(table) {
    // The table is 256 triples of SN levels, for SN channels 1, 2, 3.
    for (let u8 = 0; u8 < 256; ++u8) {
      this.beeb_u8_to_sn_vol_trio1[u8] = table[(u8 * 3) + 0];
      this.beeb_u8_to_sn_vol_trio2[u8] = table[(u8 * 3) + 1];
      this.beeb_u8_to_sn_vol_trio3[u8] = table[(u8 * 3) + 2];
    }
  }

  setupBeebOdometerTables() {
    // "Odometer" tables: SN channel 1 is the coarse digit and channels 2 and
    // 3 are finer digits, so that neighbouring u8 values mostly change one
    // channel. Built offline by dynamic programming, trading static error
    // against switching error for writes 8us apart, at 70% of full output.
    // odo222 is for SN periods 2,2,2 and odo111 for periods 1,1,1.
    // Each is 256 triples of SN levels for SN channels 1, 2, 3.
    this.beeb_trio_odo222 = new Uint8Array([
      15,15,15, 15,15,15, 15,15,15, 14,15,15, 14,15,15, 14,15,15, 13,15,15, 12,15,15,
      12,15,15, 11,15,15, 14,14,15, 13,14,15, 13,13,15, 14,12,15, 13,12,15, 12,12,15,
      13,14,14, 13,14,13, 13,13,13, 14,12,13, 13,12,13, 12,12,13, 11,13,13, 10,14,13,
      10,13,13, 10,12,14, 10,12,13, 10,11,14, 10,11,13,  9,12,13,  9,11,14,  8,13,13,
       8,12,14,  8,12,13,  8,11,14,  8,11,13,  7,13,13,  7,12,14,  7,12,13,  7,11,14,
       7,11,13,  7,10,14,  7,10,13,  7,10,13,  6,12,13,  6,11,14,  6,11,13,  6,10,14,
       6,10,14,  6,10,13,  5,13,13,  5,12,14,  5,12,13,  5,11,14,  5,11,13,  5,10,14,
       5,10,14,  4,14,14,  4,14,14,  4,13,14,  4,13,13,  4,12,14,  4,12,13,  4,11,14,
       4,11,13,  4,10,14,  4,10,13,  4,10,13,  4, 9,14,  4, 9,14,  3,14,14,  3,14,14,
       3,13,14,  3,13,13,  3,12,13,  3,12,13,  3,12,12,  3,11,13,  3,10,14,  3,10,13,
       3,10,12,  3,10,12,  3, 9,13,  3, 9,13,  3, 9,12,  3, 8,14,  3, 8,13,  3, 8,13,
       2,13,13,  2,13,13,  2,12,13,  2,11,14,  2,11,13,  2,10,14,  2,10,14,  2,10,13,
       2,10,12,  2,10,12,  2, 9,13,  2, 9,12,  2, 9,12,  2, 8,14,  2, 8,13,  2, 8,12,
       2, 8,12,  1,14,14,  1,14,14,  1,13,14,  1,13,14,  1,12,14,  1,12,13,  1,11,14,
       1,11,13,  1,10,14,  1,10,14,  1,10,13,  1, 9,14,  1, 9,14,  1, 9,13,  1, 9,12,
       1, 8,14,  1, 8,14,  1, 8,13,  1, 8,12,  1, 8,12,  1, 7,14,  1, 7,14,  1, 7,13,
       1, 7,12,  1, 7,12,  0,14,14,  0,14,14,  0,13,14,  0,13,14,  0,12,14,  0,12,13,
       0,11,14,  0,11,13,  0,10,14,  0,10,14,  0,10,13,  0, 9,14,  0, 9,14,  0, 9,13,
       0, 9,12,  0, 8,14,  0, 8,14,  0, 8,13,  0, 8,12,  0, 8,12,  0, 7,14,  0, 7,14,
       0, 7,13,  0, 7,12,  0, 7,12,  0, 7,11,  0, 7,11,  0, 6,14,  0, 6,13,  0, 6,12,
       0, 6,12,  0, 6,11,  0, 6,11,  0, 6,11,  0, 5,14,  0, 5,14,  0, 5,13,  0, 5,12,
       0, 5,12,  0, 5,11,  0, 5,11,  0, 5,10,  0, 5,10,  0, 5,10,  0, 4,14,  0, 4,14,
       0, 4,13,  0, 4,12,  0, 4,12,  0, 4,11,  0, 4,11,  0, 4,10,  0, 4,10,  0, 4,10,
       0, 4, 9,  0, 4, 9,  0, 4, 9,  0, 3,14,  0, 3,13,  0, 3,13,  0, 3,12,  0, 3,11,
       0, 3,11,  0, 3,11,  0, 3,10,  0, 3,10,  0, 3,10,  0, 3, 9,  0, 3, 9,  0, 3, 9,
       0, 3, 8,  0, 3, 8,  0, 3, 8,  0, 2,13,  0, 2,13,  0, 2,12,  0, 2,12,  0, 2,11,
       0, 2,11,  0, 2,10,  0, 2,10,  0, 2,10,  0, 2, 9,  0, 2, 9,  0, 2, 9,  0, 2, 9,
       0, 1,15,  0, 1,15,  0, 1,15,  0, 1,15,  0, 1,15,  0, 1,14,  0, 1,14,  0, 1,14,
       0, 1,13,  0, 1,12,  0, 1,12,  0, 1,11,  0, 1,11,  0, 1,10,  0, 1,10,  0, 1,10,
       0, 1, 9,  0, 1, 9,  0, 1, 9,  0, 1, 9,  0, 1, 8,  0, 1, 8,  0, 1, 8,  0, 1, 8,
       0, 1, 7,  0, 1, 7,  0, 1, 7,  0, 1, 7,  0, 1, 7,  0, 0,14,  0, 0,14,  0, 0,14,
       0, 0,14,  0, 0,13,  0, 0,12,  0, 0,12,  0, 0,11,  0, 0,11,  0, 0,10,  0, 0,10
    ]);
    this.beeb_trio_odo111 = new Uint8Array([
      15,15,15, 15,15,15, 15,15,15, 14,15,15, 14,15,15, 14,15,15, 13,15,15, 12,15,15,
      12,15,15, 11,15,15, 14,14,15, 13,14,15, 13,13,15, 14,12,15, 13,12,15, 12,12,15,
      13,11,15, 14,10,15, 13,10,15, 11,14,14, 11,13,14, 11,14,13, 11,12,14, 10,14,13,
      10,13,13, 10,14,12, 10,12,13, 10,11,14,  9,14,12,  9,12,13,  9,11,14,  8,13,13,
       8,14,12,  8,12,13,  8,11,14,  7,14,13,  7,13,13,  7,14,12,  7,12,13,  7,11,14,
       7,11,13,  7,10,14,  7,10,14,  6,14,12,  6,13,12,  6,14,11,  6,13,11,  6,13,11,
       6,11,12,  6,10,13,  6, 9,14,  6, 9,14,  5,14,11,  5,14,11,  5,13,11,  5,11,12,
       5,11,12,  5,10,13,  5, 9,14,  5, 9,14,  4,15,10,  4,15,10,  4,14,11,  4,14,11,
       4,13,11,  4,12,11,  4,14,10,  4,13,10,  4,12,10,  4,12,10,  4,10,11,  4, 9,12,
       4, 9,12,  4, 8,13,  4, 8,13,  3,15, 9,  3,15, 9,  3,14,10,  3,14,10,  3,13,10,
       3,12,10,  3,12,10,  3,10,11,  3,10,11,  3, 9,12,  3, 8,14,  3, 8,13,  3, 8,12,
       3, 8,12,  3, 7,14,  3, 7,14,  2,15, 9,  2,15, 9,  2,14,10,  2,14,10,  2,13,10,
       2,12,10,  2,12,10,  2,10,11,  2, 9,12,  2, 9,12,  2, 8,13,  2, 9,11,  2, 8,12,
       2, 8,12,  2, 7,14,  2, 7,14,  2, 6,15,  2, 6,15,  2, 6,15,  1,14,11,  1,14,11,
       1,13,11,  1,12,11,  1,14,10,  1,13,10,  1,12,10,  1,12,10,  1,10,11,  1, 9,12,
       1, 9,12,  1, 8,13,  1, 9,11,  1, 8,12,  1, 8,12,  1, 7,14,  1, 7,14,  1, 7,13,
       1, 7,12,  1, 7,12,  1, 7,12,  1, 6,14,  1, 6,14,  1, 6,14,  1, 5,15,  1, 5,15,
       0,15, 9,  0,15, 9,  0,14,10,  0,14,10,  0,13,10,  0,12,10,  0,12,10,  0,10,11,
       0, 9,12,  0, 9,12,  0, 8,13,  0, 9,11,  0, 8,12,  0, 8,12,  0, 7,14,  0, 7,14,
       0, 7,13,  0, 7,12,  0, 7,12,  0, 7,11,  0, 7,11,  0, 6,13,  0, 6,13,  0, 6,12,
       0, 6,12,  0, 6,11,  0, 6,11,  0, 6,11,  0, 5,14,  0, 5,14,  0, 5,13,  0, 5,12,
       0, 5,12,  0, 5,11,  0, 5,11,  0, 5,10,  0, 5,10,  0, 5,10,  0, 4,14,  0, 4,14,
       0, 4,13,  0, 4,12,  0, 4,12,  0, 4,11,  0, 4,11,  0, 4,10,  0, 4,10,  0, 4,10,
       0, 4,10,  0, 3,14,  0, 3,14,  0, 3,14,  0, 3,13,  0, 3,13,  0, 3,12,  0, 3,11,
       0, 3,11,  0, 3,11,  0, 3,10,  0, 3,10,  0, 3,10,  0, 3, 9,  0, 3, 9,  0, 3, 9,
       0, 3, 9,  0, 2,14,  0, 2,14,  0, 2,14,  0, 2,13,  0, 2,12,  0, 2,12,  0, 2,11,
       0, 2,11,  0, 2,10,  0, 2,10,  0, 2,10,  0, 2, 9,  0, 2, 9,  0, 2, 9,  0, 2, 9,
       0, 2, 8,  0, 2, 8,  0, 2, 8,  0, 2, 8,  0, 2, 8,  0, 1,14,  0, 1,14,  0, 1,14,
       0, 1,13,  0, 1,12,  0, 1,12,  0, 1,11,  0, 1,11,  0, 1,10,  0, 1,10,  0, 1,10,
       0, 1, 9,  0, 1, 9,  0, 1, 9,  0, 1, 9,  0, 1, 8,  0, 1, 8,  0, 1, 8,  0, 1, 8,
       0, 0,15,  0, 0,15,  0, 0,15,  0, 0,15,  0, 0,15,  0, 0,15,  0, 0,14,  0, 0,14,
       0, 0,14,  0, 0,13,  0, 0,12,  0, 0,12,  0, 0,11,  0, 0,11,  0, 0,10,  0, 0,10
    ]);
  }

  process(inputs, outputs, parameters) {
    const output = outputs[0];
    const output_channel = output[0];
    const length = output_channel.length;

    const is_amiga = this.is_amiga;

    let value;

    for (let i = 0; i < length; ++i) {
      if (is_amiga) {
        value = this.processAmiga();
      } else {
        value = this.processBeeb();
      }

      output_channel[i] = value;

      this.host_samples_counter--;
      if (this.host_samples_counter > 0) {
        continue;
      }

      // It's a song tick.
      // Check if it's the first tick in a line, or not.
      this.host_samples_counter = this.host_samples_per_tick;
      this.mod_ticks_counter++;
      if (this.mod_ticks_counter == this.mod_speed) {
        this.mod_ticks_counter = 0;

        if (this.is_playing) {
          this.loadMODRowAndAdvance();
        }
      } else {
        // Do post-first-tick effects.
        for (let j = 0; j < 4; ++j) {
          const arp_base_note = this.mod_arp_base_note[j];
          if (arp_base_note != -1) {
            let arp_note;
            switch (this.mod_ticks_counter % 3) {
            case 0:
              arp_note = arp_base_note;
              break;
            case 1:
              arp_note = this.mod_arp_note2[j];
              break;
            case 2:
              arp_note = this.mod_arp_note3[j];
              break;
            }
            // The arpeggio's notes come from the channel's finetune row. As
            // in ProTracker, a note past the end of the row reads on into the
            // next row (or, for finetune -1, the padding).
            const finetune = this.getChannelFinetune(j);
            const arp_period = this.pt_periods[(finetune * 37) + arp_note];
            this.setMODPeriod(j, arp_period);
          }
          const volume_slide = this.mod_volume_slide[j];
          let new_volume = (this.mod_volume[j] + volume_slide);
          if (new_volume < 0) {
            new_volume = 0;
          } else if (new_volume > 64) {
            new_volume = 64;
          }
          this.mod_volume[j] = new_volume;
          if (this.mod_ticks_counter == this.mod_note_cut_tick[j]) {
            this.cutMODNote(j);
          }
          if (this.mod_vibrato[j]) {
            // ProTracker's vibrato: a sine table lookup scaled by the depth,
            // added to the period for the first half of the cycle and
            // subtracted for the second. The position steps by the speed
            // each tick, through a cycle of 64.
            const vibrato_pos = this.mod_vibrato_pos[j];
            let vibrato_delta = this.vibrato_sine[vibrato_pos & 31];
            vibrato_delta *= this.mod_vibrato_depth[j];
            vibrato_delta >>= 7;
            if (vibrato_pos & 32) {
              vibrato_delta = -vibrato_delta;
            }
            this.setMODOutputPeriod(j, (this.mod_period[j] + vibrato_delta));
            this.mod_vibrato_pos[j] =
                ((vibrato_pos + this.mod_vibrato_speed[j]) & 63);
          }
          const portamento = this.mod_portamento[j];
          if (portamento == 0) {
            continue;
          }
          let period = this.mod_period[j];
          period += portamento;
          const target = this.mod_portamento_target[j];
          if (target != 0) {
            if (((portamento > 0) && (period >= target)) ||
                ((portamento < 0) && (period <= target))) {
              period = target;
              this.mod_portamento[j] = 0;
            }
          }
          this.setMODPeriod(j, period);
        }
      }
    }

    return true;
  }

  processAmiga() {
    const amiga_clocks_per_host_sample = this.amiga_clocks_per_host_sample;

    this.amiga_counters[0] -= amiga_clocks_per_host_sample;
    while (this.amiga_counters[0] <= 0) {
      this.amiga_counters[0] += this.mod_output_period[0];
      this.advanceGeneric(0);
    }
    this.amiga_counters[1] -= amiga_clocks_per_host_sample;
    while (this.amiga_counters[1] <= 0) {
      this.amiga_counters[1] += this.mod_output_period[1];
      this.advanceGeneric(1);
    }
    this.amiga_counters[2] -= amiga_clocks_per_host_sample;
    while (this.amiga_counters[2] <= 0) {
      this.amiga_counters[2] += this.mod_output_period[2];
      this.advanceGeneric(2);
    }
    this.amiga_counters[3] -= amiga_clocks_per_host_sample;
    while (this.amiga_counters[3] <= 0) {
      this.amiga_counters[3] += this.mod_output_period[3];
      this.advanceGeneric(3);
    }

    // Paula applies volume to the 8-bit sample without re-quantizing it, and
    // can't clip a channel, so there's no rounding or clipping here.
    let value0 = this.s8_outputs[0];
    let value1 = this.s8_outputs[1];
    let value2 = this.s8_outputs[2];
    let value3 = this.s8_outputs[3];
    if (this.do_volumes) {
      value0 *= (this.mod_volume[0] / 64);
      value1 *= (this.mod_volume[1] / 64);
      value2 *= (this.mod_volume[2] / 64);
      value3 *= (this.mod_volume[3] / 64);
    }
    let value = value0;
    value += value1;
    value += value2;
    value += value3;
    // Value is -512 to 508 (or more, with a sample gain above 1.0).
    // Convert to 0 to 0.5, which gives a similar volume output to the beeb
    // players, thus enabling better direct comparisons.
    value += 512.0;
    value /= 1020.0;
    value /= 2.0;

    return value;
  }

  advanceGeneric(channel) {
    let index = this.mod_sample_index[channel];
    index++;
    if (index == this.mod_sample_end[channel]) {
      if (this.mod_sample_repeat_length[channel] > 2) {
        const repeat_start = this.mod_sample_repeat_start[channel];
        index = repeat_start;
        this.mod_sample_end[channel] =
            (repeat_start + this.mod_sample_repeat_length[channel]);
      } else {
        this.loadSilentMODSample(channel);
        // Not mod_sample_index, which is -1, ready to be incremented at the
        // next tick. This is that tick, so start at 0.
        index = 0;
      }
    }
    this.mod_sample_index[channel] = index;

    if (this.mod_sample_half_res[channel]) {
      index &= ~1;
    }

    let s8_output = this.mod_sample_binary[channel][index];
    if (this.mod_sample_flip[channel]) {
      s8_output = -s8_output;
      if (s8_output == 128) {
        s8_output = 127;
      }
    }
    const effect_table = this.mod_sample_effect_table[channel];
    if (effect_table != null) {
      // Need to convert to u8 for an index into the lookup table.
      const u8_index = (s8_output + 128);
      s8_output = effect_table[u8_index];
    }

    if (this.do_gains) {
      s8_output *= this.mod_gain[channel];
    }

    // No volume, rounding or clipping here: each mode does its own.
    this.s8_outputs[channel] = s8_output;
  }

  getMergedChannelValue(channel) {
    // For the merged modes: linear volume, then round and clip to s8, before
    // the channels are added together.
    let s8_output = this.s8_outputs[channel];
    if (this.do_volumes) {
      let volume = this.mod_volume[channel];
      s8_output *= volume;
      s8_output /= 64;
    }

    if (s8_output > 127) {
      s8_output = 127;
    } else if (s8_output < -128) {
      s8_output = -128;
    } else {
      s8_output = Math.round(s8_output);
    }

    return s8_output;
  }

  processBeebSeparate() {
    const beeb_sn_write_slot = this.beeb_sn_write_slot;

    if (beeb_sn_write_slot >= 4) {
      return;
    }

    this.advanceBeeb(beeb_sn_write_slot);
    // Like the beeb player's converter (sample_adjust): add the offset, then
    // round and clip once. Clipping only after the offset keeps the headroom
    // that a negative offset gives a sample with gain.
    let u8_sample_value = this.s8_outputs[beeb_sn_write_slot];
    u8_sample_value += this.mod_offset[beeb_sn_write_slot];
    // Round halves away from zero, like C's round().
    u8_sample_value =
        (Math.sign(u8_sample_value) * Math.round(Math.abs(u8_sample_value)));
    u8_sample_value += 128;

    if (u8_sample_value > 255) {
      u8_sample_value = 255;
    } else if (u8_sample_value < 0) {
      u8_sample_value = 0;
    }

    let sn_vol = this.beeb_u8_to_sn_vol[u8_sample_value];
    sn_vol = this.applyBeebVolume(beeb_sn_write_slot, sn_vol);
    this.beeb_sn_vols[beeb_sn_write_slot] = sn_vol;
  }

  applyBeebVolume(channel, sn_vol) {
    if (!this.do_volumes) {
      return sn_vol;
    }
    let volume = this.mod_volume[channel];
    // The TDM pair each have their SN channel half the time, so they are
    // quieter. The beeb player's converter compensates by boosting the
    // MOD volume (tdm_boost 3 is about 2.0 here), capped at full volume.
    if (this.isTDMChannel(channel)) {
      volume *= this.tdm_boost_mod;
      volume = Math.round(volume);
      if (volume > 64) {
        volume = 64;
      }
    }
    // Each level is one SN volume stop (2dB) quieter, and the mute level is
    // 15, so adding it always gives 15 (off).
    const level = this.beeb_volume_to_level[volume];
    sn_vol += level;
    if (sn_vol > 15) {
      sn_vol = 15;
    }
    return sn_vol;
  }

  processBeebMerged() {
    const beeb_sn_write_slot = this.beeb_sn_write_slot;

    if (beeb_sn_write_slot == 0) {
      this.advanceBeeb(0);
      this.advanceBeeb(1);
      this.advanceBeeb(2);
      this.advanceBeeb(3);
      // Range is 0 - 252, midpoint of 128.
      let samples_total = ((this.getMergedChannelValue(0) + 128) >> 2);
      samples_total += ((this.getMergedChannelValue(1) + 128) >> 2);
      samples_total += ((this.getMergedChannelValue(2) + 128) >> 2);
      samples_total += ((this.getMergedChannelValue(3) + 128) >> 2);
      // Center midpoint to 0.
      // Range is -128 to 124.
      samples_total -= 128;
      // Apply gain.
      // 2x is about right but can be too much for some songs.
      samples_total *= this.beeb_merged_gain;
      samples_total = Math.round(samples_total);
      samples_total += this.beeb_offset;
      // Clip.
      if (samples_total < -128) {
        samples_total = -128;
      } else if (samples_total > 127) {
        samples_total = 127;
      }
      // Convert back to u8.
      samples_total += 128;

      this.beeb_samples_total = samples_total;
    }

    const samples_total = this.beeb_samples_total;
    if (this.beeb_channels == 2) {
      /* Output via 2 merged channels. */
      if (beeb_sn_write_slot == 0) {
        const sn_vol1 = this.beeb_u8_to_sn_vol_pair1[samples_total];
        this.beeb_sn_vols[0] = sn_vol1;
        // Silence the unused channels in this mode in case coming from a
        // different mode.
        this.beeb_sn_vols[2] = 0xF;
        this.beeb_sn_vols[3] = 0xF;
      } else if (beeb_sn_write_slot == 1) {
        const sn_vol2 = this.beeb_u8_to_sn_vol_pair2[samples_total];
        this.beeb_sn_vols[1] = sn_vol2;
      }
    } else {
      /* Output via 3 merged channels. */
      if (beeb_sn_write_slot == 0) {
        const sn_vol1 = this.beeb_u8_to_sn_vol_trio1[samples_total];
        this.beeb_sn_vols[0] = sn_vol1;
        // Silence the unused channels in this mode in case coming from a
        // different mode.
        this.beeb_sn_vols[3] = 0xF;
      } else if (beeb_sn_write_slot == 1) {
        const sn_vol2 = this.beeb_u8_to_sn_vol_trio2[samples_total];
        this.beeb_sn_vols[1] = sn_vol2;
      } else if (beeb_sn_write_slot == 2) {
        const sn_vol3 = this.beeb_u8_to_sn_vol_trio3[samples_total];
        this.beeb_sn_vols[2] = sn_vol3;
      }
    }
  }

  processBeeb_1_1_2() {
    const beeb_sn_write_slot = this.beeb_sn_write_slot;

    if (beeb_sn_write_slot >= 4) {
      return;
    }

    this.advanceBeeb(beeb_sn_write_slot);
    let u8_sample_value =
        (this.getMergedChannelValue(beeb_sn_write_slot) + 128);

    if (beeb_sn_write_slot < 2) {
      u8_sample_value += this.beeb_offset;
      if (u8_sample_value > 255) {
        u8_sample_value = 255;
      } else if (u8_sample_value < 0) {
        u8_sample_value = 0;
      }
      const sn_vol = this.beeb_u8_to_sn_vol[u8_sample_value];
      this.beeb_sn_vols[beeb_sn_write_slot] = sn_vol;
    } else if (beeb_sn_write_slot == 2) {
      this.beeb_samples_total = u8_sample_value;
    } else {
      let samples_total = (u8_sample_value >> 1);
      samples_total += (this.beeb_samples_total >> 1);
      // Center to zero before applying gain.
      samples_total -= 128;
      samples_total *= this.beeb_merged_gain;
      samples_total = Math.round(samples_total);
      samples_total += this.beeb_offset;
      // Back to u8.
      samples_total += 128;
      if (samples_total > 255) {
        samples_total = 255;
      } else if (samples_total < 0) {
        samples_total = 0;
      }
      const sn_vol = this.beeb_u8_to_sn_vol[samples_total];
      this.beeb_sn_vols[2] = sn_vol;
      // Silence the unused channels in this mode in case coming from a
      // different mode.
      this.beeb_sn_vols[3] = 0xF;
    }
  }

  processBeebTDM() {
    const beeb_sn_write_slot = this.beeb_sn_write_slot;

    // The TDM pair share SN channel 3 (index 2). Their writes must be equally
    // spaced, so they go in slots 0 and 4 of the 8 slots per 64us.
    // The other two MOD channels have SN channels 1 and 2 to themselves.
    let mod_channel;
    let sn_channel;
    if (beeb_sn_write_slot == 0) {
      mod_channel = this.beeb_tdm_order[0];
      sn_channel = 2;
    } else if (beeb_sn_write_slot == 4) {
      mod_channel = this.beeb_tdm_order[1];
      sn_channel = 2;
    } else if (beeb_sn_write_slot == 1) {
      mod_channel = this.beeb_tdm_order[2];
      sn_channel = 0;
    } else if (beeb_sn_write_slot == 2) {
      mod_channel = this.beeb_tdm_order[3];
      sn_channel = 1;
    } else {
      return;
    }

    this.advanceBeeb(mod_channel);
    // Like the beeb player's converter (sample_adjust): add the offset, then
    // round and clip once. Clipping only after the offset keeps the headroom
    // that a negative offset gives a sample with gain.
    let u8_sample_value = this.s8_outputs[mod_channel];
    u8_sample_value += this.mod_offset[mod_channel];
    // Round halves away from zero, like C's round().
    u8_sample_value =
        (Math.sign(u8_sample_value) * Math.round(Math.abs(u8_sample_value)));
    u8_sample_value += 128;

    if (u8_sample_value > 255) {
      u8_sample_value = 255;
    } else if (u8_sample_value < 0) {
      u8_sample_value = 0;
    }

    let sn_vol = this.beeb_u8_to_sn_vol[u8_sample_value];
    // Optionally boost the TDM pair by a number of SN volume stops.
    // Each stop is 2dB. This clips the loudest part of loud samples, but
    // samples are often lowered by an offset, which leaves some headroom.
    if (sn_channel == 2) {
      sn_vol -= this.tdm_boost_sn;
      if (sn_vol < 0) {
        sn_vol = 0;
      } else if (sn_vol > 15) {
        sn_vol = 15;
      }
    }
    // After the boost, so that a muted note stays muted.
    sn_vol = this.applyBeebVolume(mod_channel, sn_vol);
    this.beeb_sn_vols[sn_channel] = sn_vol;
    // Silence the unused channel in this mode in case coming from a
    // different mode.
    this.beeb_sn_vols[3] = 0xF;
  }

  processBeebTDMTDM() {
    const beeb_sn_write_slot = this.beeb_sn_write_slot;

    // All four MOD channels are TDM: two pairs, each sharing one SN channel,
    // so every MOD channel has an SN channel half the time and they all come
    // out equally loud (6dB down), with no boost needed.
    // The pairs follow the TDM checkboxes: the first two ticked channels
    // share SN channel 2 (index 1), the other two share SN channel 1
    // (index 0). With the default ticks (3 and 4) that is MOD 1 and 2 on SN
    // channel 1, MOD 3 and 4 on SN channel 2.
    // Each pair's writes must be equally spaced, so pair one goes in slots 0
    // and 4 of the 8 slots per 64us, pair two in slots 2 and 6.
    // SN channels 1 and 2 should use periods 1, 2 or 4, which fit whole
    // carrier cycles into each 32us half.
    let mod_channel;
    let sn_channel;
    if (beeb_sn_write_slot == 0) {
      mod_channel = this.beeb_tdm_order[2];
      sn_channel = 0;
    } else if (beeb_sn_write_slot == 4) {
      mod_channel = this.beeb_tdm_order[3];
      sn_channel = 0;
    } else if (beeb_sn_write_slot == 2) {
      mod_channel = this.beeb_tdm_order[0];
      sn_channel = 1;
    } else if (beeb_sn_write_slot == 6) {
      mod_channel = this.beeb_tdm_order[1];
      sn_channel = 1;
    } else {
      return;
    }

    this.advanceBeeb(mod_channel);
    // As processBeebTDM(): add the offset, then round and clip once.
    let u8_sample_value = this.s8_outputs[mod_channel];
    u8_sample_value += this.mod_offset[mod_channel];
    // Round halves away from zero, like C's round().
    u8_sample_value =
        (Math.sign(u8_sample_value) * Math.round(Math.abs(u8_sample_value)));
    u8_sample_value += 128;

    if (u8_sample_value > 255) {
      u8_sample_value = 255;
    } else if (u8_sample_value < 0) {
      u8_sample_value = 0;
    }

    let sn_vol = this.beeb_u8_to_sn_vol[u8_sample_value];
    sn_vol = this.applyBeebVolume(mod_channel, sn_vol);
    this.beeb_sn_vols[sn_channel] = sn_vol;
    // Silence the unused channels in this mode in case coming from a
    // different mode.
    this.beeb_sn_vols[2] = 0xF;
    this.beeb_sn_vols[3] = 0xF;
  }

  isTDMChannel(channel) {
    if (this.is_amiga) {
      return false;
    }
    if (this.beeb_channels != 4) {
      return false;
    }
    if (channel == this.beeb_tdm_order[0]) {
      return true;
    }
    if (channel == this.beeb_tdm_order[1]) {
      return true;
    }
    return false;
  }

  updateTDMOrder() {
    // The first two MOD channels ticked for TDM are the TDM pair. If fewer
    // than two are ticked, the unticked channels fill in, lowest first.
    let num = 0;
    for (let i = 0; i < 4; ++i) {
      if (this.is_channel_tdm[i]) {
        this.beeb_tdm_order[num] = i;
        num++;
      }
    }
    for (let i = 0; i < 4; ++i) {
      if (!this.is_channel_tdm[i]) {
        this.beeb_tdm_order[num] = i;
        num++;
      }
    }
  }

  processBeeb() {
    this.beeb_sn_cycles_counter++;
    // A new command can be given to the SN chip once every 2 SN cycles,
    // which is 8us / 125kHz.
    if (this.beeb_sn_cycles_counter & 1) {
      if (this.beeb_channels == 1) {
        /* One SN channel per MOD output channel scheme. */
        this.processBeebSeparate();
      } else if (this.beeb_channels == 0) {
        this.processBeeb_1_1_2();
      } else if (this.beeb_channels == 4) {
        /* Two separate SN channels plus a TDM pair on a third. */
        this.processBeebTDM();
      } else if (this.beeb_channels == 5) {
        /* Two TDM pairs, each on its own SN channel. */
        this.processBeebTDMTDM();
      } else {
        this.processBeebMerged();
      }

      //  7.8kHz: 16 write slots.
      // 10.4kHz: 12 write slots.
      // 12.5kHz: 10 write slots.
      // 13.9kHz: 9 write slots.
      // 15.6kHz: 8 write slots.
      // 17.9kHz: 7 write slots.
      // 20.8kHz: 6 write slots.
      this.beeb_sn_write_slot++;
      if (this.beeb_sn_write_slot >= this.beeb_num_sn_write_slots) {
        this.beeb_sn_write_slot = 0;
      }
    }

    let value = 0;
    if (this.beeb_sn_is_highs[0]) {
      value += this.beeb_sn_vol_to_output[this.beeb_sn_vols[0]];
    }
    if (this.beeb_sn_is_highs[1]) {
      value += this.beeb_sn_vol_to_output[this.beeb_sn_vols[1]];
    }
    if (this.beeb_sn_is_highs[2]) {
      value += this.beeb_sn_vol_to_output[this.beeb_sn_vols[2]];
    }
    if (this.beeb_sn_is_highs[3]) {
      value += this.beeb_sn_vol_to_output[this.beeb_sn_vols[3]];
    }
    // Divide in a way that leads to similar volume levels across all players.
    value /= this.beeb_output_divider;

    this.beeb_sn_counters[0]--;
    if (this.beeb_sn_counters[0] == 0) {
      this.beeb_sn_counters[0] = this.beeb_sn_period[0];
      this.beeb_sn_is_highs[0] = !this.beeb_sn_is_highs[0];
    }
    this.beeb_sn_counters[1]--;
    if (this.beeb_sn_counters[1] == 0) {
      this.beeb_sn_counters[1] = this.beeb_sn_period[1];
      this.beeb_sn_is_highs[1] = !this.beeb_sn_is_highs[1];
    }
    this.beeb_sn_counters[2]--;
    if (this.beeb_sn_counters[2] == 0) {
      this.beeb_sn_counters[2] = this.beeb_sn_period[2];
      this.beeb_sn_is_highs[2] = !this.beeb_sn_is_highs[2];
    }
    this.beeb_sn_counters[3]--;
    if (this.beeb_sn_counters[3] == 0) {
      this.beeb_sn_counters[3] = this.beeb_sn_period[3];
      this.beeb_sn_is_highs[3] = !this.beeb_sn_is_highs[3];
    }

    return value;
  }

  advanceBeeb(channel) {
    let subindex = this.beeb_mod_sample_subindexes[channel];
    subindex += this.beeb_channel_advances_lo[channel];
    if (subindex >= 256) {
      subindex -= 256;
      this.advanceGeneric(channel);
    }
    this.beeb_mod_sample_subindexes[channel] = subindex;
    let index_increment = this.beeb_channel_advances_hi[channel];
    while (index_increment > 0) {
      this.advanceGeneric(channel);
      index_increment--;
    }
  }

  handleMessage(event) {
    const data_array = event.data;
    const name = data_array[0];
    if (name == "NEWSONG") {
      const num_patterns = data_array[1];
      const num_positions = data_array[2];
      this.handleNewSong(num_patterns, num_positions);
    } else if (name == "SAMPLE") {
      const index = data_array[1];
      const sample = data_array[2];
      if ((index > 0) && (index < 32)) {
        this.samples[index] = sample;
      }
      this.sample_half_res[index] = undefined;
      this.sample_flip[index] = undefined;
      this.sample_gain[index] = undefined;
      this.sample_offset[index] = undefined;
      this.sample_effect[index] = undefined;
    } else if (name == "PATTERN") {
      const index = data_array[1];
      const pattern = data_array[2];
      this.patterns[index] = pattern;
    } else if (name == "POSITION") {
      const index = data_array[1];
      const pattern_index = data_array[2];
      this.positions[index] = pattern_index;
    } else if (name == "PLAY") {
      const position = data_array[1];
      const speed = data_array[2];
      // Start the SN carriers and write slots afresh, so that every play
      // has the same alignment relative to the song.
      // This is before handleStop() because handleStop() sets up the
      // advances for the silent sample.
      this.resetBeeb();
      this.handleStop();
      this.handlePlay(position, speed);
    } else if (name == "STOP") {
      this.handleStop();
    } else if (name == "AMIGA") {
      this.is_amiga = true;
    } else if (name == "BEEB_SEPARATE_15K") {
      this.is_amiga = false;
      this.beeb_channels = 1;
      this.beeb_period_advances = this.beeb_period_advances_15k;
      this.beeb_num_sn_write_slots = 8;
      this.beeb_output_divider = 3.0;
    } else if (name == "BEEB_SEPARATE_20K") {
      this.is_amiga = false;
      this.beeb_channels = 1;
      this.beeb_period_advances = this.beeb_period_advances_20k;
      this.beeb_num_sn_write_slots = 6;
      this.beeb_output_divider = 3.0;
    } else if (name == "BEEB_12K_1_1_2") {
      this.is_amiga = false;
      this.beeb_channels = 0;
      this.beeb_period_advances = this.beeb_period_advances_12k;
      this.beeb_num_sn_write_slots = 10;
      this.beeb_output_divider = 3.0;
    } else if (name == "BEEB_TDM_15K") {
      this.is_amiga = false;
      this.beeb_channels = 4;
      this.beeb_period_advances = this.beeb_period_advances_15k;
      this.beeb_num_sn_write_slots = 8;
      this.beeb_output_divider = 3.0;
    } else if (name == "BEEB_TDM_TDM_15K") {
      this.is_amiga = false;
      this.beeb_channels = 5;
      this.beeb_period_advances = this.beeb_period_advances_15k;
      this.beeb_num_sn_write_slots = 8;
      // Two SN channels carry the output, as in the merged to 2 modes.
      this.beeb_output_divider = 2.0;
    } else if (name == "BEEB_MERGED2_7K") {
      this.is_amiga = false;
      this.beeb_channels = 2;
      this.beeb_period_advances = this.beeb_period_advances_7k;
      this.beeb_num_sn_write_slots = 16;
      this.beeb_output_divider = 2.0;
    } else if (name == "BEEB_MERGED2_10K") {
      this.is_amiga = false;
      this.beeb_channels = 2;
      this.beeb_period_advances = this.beeb_period_advances_10k;
      this.beeb_num_sn_write_slots = 12;
      this.beeb_output_divider = 2.0;
    } else if (name == "BEEB_MERGED2_15K") {
      this.is_amiga = false;
      this.beeb_channels = 2;
      this.beeb_period_advances = this.beeb_period_advances_15k;
      this.beeb_num_sn_write_slots = 8;
      this.beeb_output_divider = 2.0;
    } else if (name == "BEEB_MERGED3_7K") {
      this.is_amiga = false;
      this.beeb_channels = 3;
      this.beeb_num_sn_write_slots = 16;
      this.beeb_period_advances = this.beeb_period_advances_7k;
      this.beeb_output_divider = 3.0;
    } else if (name == "BEEB_MERGED3_10K") {
      this.is_amiga = false;
      this.beeb_channels = 3;
      this.beeb_num_sn_write_slots = 12;
      this.beeb_period_advances = this.beeb_period_advances_10k;
      this.beeb_output_divider = 3.0;
    } else if (name == "BEEB_MERGED3_12K") {
      this.is_amiga = false;
      this.beeb_channels = 3;
      this.beeb_num_sn_write_slots = 10;
      this.beeb_period_advances = this.beeb_period_advances_12k;
      this.beeb_output_divider = 3.0;
    } else if (name == "BEEB_MERGED3_13K") {
      // A 72us loop only fits whole carrier cycles for SN periods 1 and 3.
      this.is_amiga = false;
      this.beeb_channels = 3;
      this.beeb_num_sn_write_slots = 9;
      this.beeb_period_advances = this.beeb_period_advances_13k;
      this.beeb_output_divider = 3.0;
    } else if (name == "BEEB_MERGED3_15K") {
      this.is_amiga = false;
      this.beeb_channels = 3;
      this.beeb_num_sn_write_slots = 8;
      this.beeb_period_advances = this.beeb_period_advances_15k;
      this.beeb_output_divider = 3.0;
    } else if (name == "BEEB_MERGED3_17K") {
      // A 56us loop only fits whole carrier cycles for SN periods 1 and 7.
      // Period 7 is one carrier cycle per loop: with all three writes in its
      // low half, the new levels arrive at once.
      this.is_amiga = false;
      this.beeb_channels = 3;
      this.beeb_num_sn_write_slots = 7;
      this.beeb_period_advances = this.beeb_period_advances_17k;
      this.beeb_output_divider = 3.0;
    } else if (name == "MERGED3_TABLE") {
      const table_name = data_array[1];
      if (table_name == "within1") {
        this.setupBeebTrioWithin(1);
      } else if (table_name == "within2") {
        this.setupBeebTrioWithin(2);
      } else if (table_name == "within3") {
        this.setupBeebTrioWithin(3);
      } else if (table_name == "naive") {
        this.setupBeebTrioWithin(15);
      } else if (table_name == "odo222") {
        this.setupBeebTrioFromTable(this.beeb_trio_odo222);
      } else if (table_name == "odo111") {
        this.setupBeebTrioFromTable(this.beeb_trio_odo111);
      }
    } else if (name == "BEEB_MERGED_GAIN") {
      const gain = data_array[1];
      this.beeb_merged_gain = gain;
    } else if (name == "BEEB_OFFSET") {
      const offset = data_array[1];
      this.beeb_offset = offset;
    } else if (name == "TDM_BOOST_MOD") {
      const boost = data_array[1];
      this.tdm_boost_mod = boost;
    } else if (name == "TDM_BOOST_SN") {
      const boost = data_array[1];
      this.tdm_boost_sn = boost;
    } else if (name == "PLAY_CHANNEL") {
      const channel = data_array[1];
      const is_play = data_array[2];
      // Stop any in-progress note.
      this.handlePlaySample(channel, 0, 0);
      this.is_channel_playing[channel] = is_play;
    } else if (name == "TDM_CHANNEL") {
      const channel = data_array[1];
      const is_tdm = data_array[2];
      this.is_channel_tdm[channel] = is_tdm;
      this.updateTDMOrder();
    } else if (name == "SN_PERIOD") {
      const channel = data_array[1];
      const period = data_array[2];
      this.beeb_sn_period[channel] = period;
    } else if (name == "SN_CARRIER_START") {
      // Takes effect at the next play.
      const channel = data_array[1];
      const carrier_start = data_array[2];
      this.beeb_sn_carrier_start[channel] = carrier_start;
    } else if (name == "PLAY_SAMPLE") {
      const channel = data_array[1];
      const sample_index = data_array[2];
      const note = data_array[3];
      this.handlePlaySample(channel, sample_index, note);
    } else if (name == "SAMPLE_HALF_RES") {
      const sample_index = data_array[1];
      const half_res = data_array[2];
      this.sample_half_res[sample_index] = half_res;
    } else if (name == "SAMPLE_FLIP") {
      const sample_index = data_array[1];
      const flip = data_array[2];
      this.sample_flip[sample_index] = flip;
    } else if (name == "SAMPLE_GAIN") {
      const sample_index = data_array[1];
      const object = data_array[2];
      let gain = Number(object);
      if (object == '') {
        gain = undefined;
      }
      this.sample_gain[sample_index] = gain;
    } else if (name == "SAMPLE_OFFSET") {
      const sample_index = data_array[1];
      const object = data_array[2];
      let offset = Number(object);
      if (object == '') {
        offset = undefined;
      }
      this.sample_offset[sample_index] = offset;
    } else if (name == "SAMPLE_EFFECT") {
      const sample_index = data_array[1];
      const effect = data_array[2];
      this.sample_effect[sample_index] = effect;
    } else if (name == "SAMPLE_VOLUME") {
      const sample_index = data_array[1];
      const volume = data_array[2];
      this.samples[sample_index].volume = volume;
    } else if (name == "VOLUMES") {
      const do_volumes = data_array[1];
      this.do_volumes = do_volumes;
    } else if (name == "VIBRATO") {
      const do_vibrato = data_array[1];
      this.do_vibrato = do_vibrato;
    } else if (name == "SLIDES") {
      const do_slides = data_array[1];
      this.do_slides = do_slides;
    } else if (name == "CUTS") {
      const do_cuts = data_array[1];
      this.do_cuts = do_cuts;
    } else if (name == "FINETUNE") {
      const do_finetune = data_array[1];
      this.do_finetune = do_finetune;
    } else if (name == "GAINS") {
      const do_gains = data_array[1];
      this.do_gains = do_gains;
    } else {
      console.log("unknown command: " + name);
      console.log("samples: ",
                  this.mod_sample[0],
                  this.mod_sample[1],
                  this.mod_sample[2],
                  this.mod_sample[3]);
      console.log("periods: ",
                  this.mod_period[0],
                  this.mod_period[1],
                  this.mod_period[2],
                  this.mod_period[3]);
      console.log(
          "beeb advances: ",
          this.beeb_channel_advances_hi[0], this.beeb_channel_advances_lo[0],
          this.beeb_channel_advances_hi[1], this.beeb_channel_advances_lo[1],
          this.beeb_channel_advances_hi[2], this.beeb_channel_advances_lo[2],
          this.beeb_channel_advances_hi[3], this.beeb_channel_advances_lo[3]);
      console.log("SN vols: ",
                  this.beeb_sn_vols[0],
                  this.beeb_sn_vols[1],
                  this.beeb_sn_vols[2],
                  this.beeb_sn_vols[3]);
    }
  }

  handleNewSong(num_patterns, num_positions) {
    this.num_patterns = num_patterns;
    this.num_positions = num_positions;

    this.handleStop();
  }

  handleStop() {
    this.is_playing = false;

    const sample0 = this.samples[0];
    for (let i = 0; i < 4; ++i) {
      this.loadSilentMODSample(i);
      this.mod_finetune[i] = 0;
    }
  }

  handlePlay(position, speed) {
    this.setMODPosition(position);

    // Song ticks are 50Hz.
    // The song speed (SPD) is defined as how many 50Hz ticks pass between
    // pattern rows.
    // A great summary of row timing may be found here:
    // https://modarchive.org/forums/index.php?topic=2709.0
    // This must be called before loadMODRow() in case that changes speed.
    this.setMODSpeed(speed);

    this.loadMODRowAndAdvance();

    this.is_playing = true;
  }

  handlePlaySample(channel, sample_index, note) {
    if (sample_index == 0) {
      this.loadSilentMODSample(channel);
    } else {
      this.mod_finetune[channel] = this.samples[sample_index].finetune;
      const period = this.getTunedPeriod(channel, this.note_to_period[note]);
      this.loadMODSample(channel, sample_index, period);
    }
  }

  loadMODRowAndAdvance() {
    const pattern = this.mod_pattern;
    var mod_row_index = this.mod_row_index;
    if (mod_row_index == 0) {
      console.log("playing position: " +
                  this.mod_position +
                  ", pattern: " +
                  this.mod_pattern_index);
    }
    const row = pattern.rows[mod_row_index];

    mod_row_index++;
    if (mod_row_index == 64) {
      mod_row_index = 0;
      this.setMODPosition(this.mod_position + 1);
    }
    this.mod_row_index = mod_row_index;

    for (let i = 0; i < 4; ++i) {
      const note = row.channels[i];
  
      let sample_index = note.sample;
      if (sample_index == 0) {
        // If no sample specified, use -1 to represent "no change from current
        // sample". Sample number 0 is reserved for the silent sample.
        sample_index = -1;
      } else {
        // As ProTracker, a sample number sets the channel's finetune, with or
        // without a note.
        this.mod_finetune[i] = this.samples[sample_index].finetune;
      }

      // The note, if any, in the song data.
      // This may be a note to play, or it can be something else, such as a
      // note to slide towards.
      const song_period = note.period;
      if (song_period != 0) {
        this.mod_last_note_period[i] = song_period;
      }
      // The note, if any, to actually play.
      let play_period = song_period;

      let new_volume = -1;
      let new_portamento = 0;
      let new_vibrato = 0;
      let new_volume_slide = 0;
      let period_adjust = 0;
      let new_arp_base_note = -1;
      let new_sample_start = 0;
      let new_note_cut_tick = -1;
      let fine_volume_slide = 0;

      const command = note.command;
      let major_command = (command >> 8);
      let minor_command = (command & 0xFF);
      switch (major_command) {
      // Arpeggio.
      case 0x0:
      {
        const note2 = (minor_command >> 4);
        const note3 = (minor_command & 0x0F);
        // Check if it's simply an empty command.
        if ((note2 == 0) && (note3 == 0)) {
          break;
        }

        for (let j = 0; j < 36; ++j) {
          if (this.note_to_period[j] <= this.mod_last_note_period[i]) {
            new_arp_base_note = j;
            break;
          }
        }
        // Lacks bounds checking.
        this.mod_arp_note2[i] = (new_arp_base_note + note2);
        this.mod_arp_note3[i] = (new_arp_base_note + note3);
        break;
      }
      // Portamento up.
      case 0x1:
        if (this.do_slides) {
          new_portamento = -minor_command;
          this.mod_portamento_target[i] = 0;
        }
        break;
      // Portamento down.
      case 0x2:
        if (this.do_slides) {
          new_portamento = minor_command;
          this.mod_portamento_target[i] = 0;
        }
        break;
      // Portamento to note.
      case 0x3:
        new_portamento = this.getTonePortamento(i, song_period, minor_command);
        // This command doesn't play a note.
        play_period = 0;
        break;
      // Portamento to note, continuing, plus volume slide.
      case 0x5:
        // The slide rate of zero means use the old slide rate. As with 3xx,
        // a note in the row is a new target, not a note to play.
        new_portamento = this.getTonePortamento(i, song_period, 0);
        new_volume_slide = this.getVolumeSlide(minor_command);
        play_period = 0;
        break;
      // Vibrato, continuing, plus volume slide.
      case 0x6:
        // Uses the previous vibrato speed and depth.
        if (this.do_vibrato) {
          new_vibrato = 1;
        }
        new_volume_slide = this.getVolumeSlide(minor_command);
        break;
      // Vibrato.
      case 0x4:
      {
        // A speed or depth of zero means keep using the previous one.
        const speed = (minor_command >> 4);
        const depth = (minor_command & 0x0F);
        if (speed != 0) {
          this.mod_vibrato_speed[i] = speed;
        }
        if (depth != 0) {
          this.mod_vibrato_depth[i] = depth;
        }
        if (this.do_vibrato) {
          new_vibrato = 1;
        }
        break;
      }
      // Sample offset: start the note at byte xx * 256 of the sample.
      case 0x9:
        // An offset of zero means use the old offset.
        if (minor_command != 0) {
          this.mod_last_sample_offset[i] = minor_command;
        }
        new_sample_start = (this.mod_last_sample_offset[i] * 256);
        break;
      // Volume slide.
      case 0xA:
        new_volume_slide = this.getVolumeSlide(minor_command);
        break;
      // Jump to the start of a song position. Positions count from 0 in the
      // MOD file and from 1 here. Often used at the end of a song to loop
      // back to somewhere other than the start.
      case 0xB:
        this.setMODPosition(minor_command + 1);
        break;
      // Set volume.
      case 0xC:
        new_volume = minor_command;
        if (new_volume > 64) {
          new_volume = 64;
        }
        break;
      // Jump to specific row in next song position.
      // Example: moondark.mod (first position)
      case 0xD:
        // TODO: what if this occurred at the last row index 63. Would it skip
        // 2 positions or 1?
        if (mod_row_index == 0) {
          alert("command 0xDxx at row index 63");
        }
        this.setMODPosition(this.mod_position + 1);
        // TODO: what if the row index is out of bounds? Is it just masked?
        if (minor_command > 63) {
          alert("command 0xDxx with excessive row index");
        }
        this.mod_row_index = minor_command;
        break;
      // Misc.
      case 0xE:
        major_command = (minor_command & 0xF0);
        minor_command = (minor_command & 0x0F);

        switch (major_command) {
        // Fineslide up.
        case 0x10:
          period_adjust = -minor_command;
          break;
        // Fineslide down.
        case 0x20:
          period_adjust = minor_command;
          break;
        // Set finetune. ProTracker only does this with a note in the row,
        // and the note plays with the new finetune.
        case 0x50:
          if (song_period != 0) {
            this.mod_finetune[i] = minor_command;
          }
          break;
        // Fine volume slide up: once, at the start of the row.
        case 0xA0:
          fine_volume_slide = minor_command;
          break;
        // Fine volume slide down: once, at the start of the row.
        case 0xB0:
          fine_volume_slide = -minor_command;
          break;
        // Note cut at tick x. If x isn't less than the speed, there's no cut.
        case 0xC0:
          if (this.do_cuts) {
            new_note_cut_tick = minor_command;
          }
          break;
        default:
          break;
        }
        break;
      // Set speed (minor 0x00-0x1F) or tempo (minor 0x20-0xFF).
      // Example: winners.mod (first position)
      case 0xF:
        if (minor_command == 0) {
          alert("command 0xF00");
        }
        if (minor_command < 0x20) {
          this.setMODSpeed(minor_command);
        }
        break;
      }

      if (play_period != 0) {
        play_period = this.getTunedPeriod(i, play_period);
        if (this.is_channel_playing[i]) {
          this.loadMODSample(i, sample_index, play_period);
          if (new_sample_start != 0) {
            // An offset past the end goes straight to the end, which then
            // goes to the loop, or silence if there's no loop. This is
            // roughly what ProTracker does.
            if (new_sample_start > this.mod_sample_end[i]) {
              new_sample_start = this.mod_sample_end[i];
            }
            // Minus 1 because the index is incremented at the first tick.
            this.mod_sample_index[i] = (new_sample_start - 1);
          }
        }
      } else {
        // No new note struck. However, if a sample was specified, it resets
        // the volume on the channel.
        if (sample_index != -1) {
          this.mod_volume[i] = this.mod_sample[i].volume;
        }
      }

      // Set these last because we may have reset them above.
      if (new_volume != -1) {
        this.mod_volume[i] = new_volume;
      }
      // After any volume reset from a sample number, as ProTracker.
      if (fine_volume_slide != 0) {
        let volume = (this.mod_volume[i] + fine_volume_slide);
        if (volume < 0) {
          volume = 0;
        } else if (volume > 64) {
          volume = 64;
        }
        this.mod_volume[i] = volume;
      }
      this.mod_portamento[i] = new_portamento;
      this.mod_volume_slide[i] = new_volume_slide;
      this.mod_vibrato[i] = new_vibrato;
      // Each row starts at the base period, removing any vibrato from the
      // previous row.
      this.setMODOutputPeriod(i, this.mod_period[i]);
      if (period_adjust != 0) {
        this.setMODPeriod(i, (this.mod_period[i] + period_adjust));
      }
      this.mod_arp_base_note[i] = new_arp_base_note;
      this.mod_note_cut_tick[i] = new_note_cut_tick;
      // EC0 cuts the note straight away.
      if (new_note_cut_tick == 0) {
        this.cutMODNote(i);
      }
    }
  }

  cutMODNote(channel) {
    // ProTracker sets the volume to 0. Without volume support, silence the
    // channel until its next note instead, as the beeb players' converters
    // do.
    if (this.do_volumes) {
      this.mod_volume[channel] = 0;
    } else {
      this.loadSilentMODSample(channel);
    }
  }

  getTonePortamento(channel, song_period, speed) {
    // If there's a new target, set it, otherwise this is a continuation.
    if (song_period != 0) {
      this.mod_portamento_target[channel] =
          this.getTunedPeriod(channel, song_period);
    }
    // If the slide rate is zero, use the old slide rate.
    if (speed == 0) {
      speed = this.mod_last_portamento[channel];
    }
    this.mod_last_portamento[channel] = speed;
    const target = this.mod_portamento_target[channel];
    // With no target, there's nothing to slide to.
    if (target == 0) {
      return 0;
    }
    if (target > this.mod_period[channel]) {
      // Sliding positively, which is a portamento down.
      return speed;
    } else {
      // Sliding negatively, which is a portamento up.
      return -speed;
    }
  }

  getVolumeSlide(minor_command) {
    const slide_down = (minor_command & 0xF);
    const slide_up = (minor_command >> 4);
    // If both are set, e.g. A28, the slide up wins and the slide down is
    // ignored. This is what ProTracker does: it only looks at the low nibble
    // if the high nibble is zero. OpenMPT does the same for MOD files.
    // Example: mod.ice02225 (positions 18 to 21, channel 3)
    if (slide_up > 0) {
      return slide_up;
    } else {
      return -slide_down;
    }
  }

  loadMODSample(channel, sample_index, period) {
    // There will be a period (the note played) but the sample may be the
    // current one for this channel.
    if (sample_index != -1) {
      const sample = this.samples[sample_index];
      this.mod_sample[channel] = sample;
      this.mod_sample_binary[channel] = sample.binary;
      this.mod_sample_end[channel] = sample.binary.length;
      this.mod_sample_repeat_start[channel] = sample.repeat_start;
      this.mod_sample_repeat_length[channel] = sample.repeat_length;
      const effect = this.sample_effect[sample_index];
      const effect_table = this.effects_tables[effect];
      this.mod_sample_effect_table[channel] = effect_table;
      this.mod_sample_half_res[channel] =
          (this.sample_half_res[sample_index] == 1);
      this.mod_sample_flip[channel] = (this.sample_flip[sample_index] == 1);
      this.mod_gain[channel] = 1.0;
      if (this.sample_gain[sample_index] !== undefined) {
        this.mod_gain[channel] = this.sample_gain[sample_index];
      }
      this.mod_offset[channel] = this.beeb_offset;
      if (this.sample_offset[sample_index] !== undefined) {
        this.mod_offset[channel] = this.sample_offset[sample_index];
      }

      this.mod_volume[channel] = this.mod_sample[channel].volume;
    }

    this.mod_sample_index[channel] = -1;

    this.setMODPeriod(channel, period);

    this.mod_volume_slide[channel] = 0;
    this.mod_portamento[channel] = 0;
    this.mod_arp_base_note[channel] = -1;
    // A new note restarts the vibrato cycle.
    this.mod_vibrato_pos[channel] = 0;

    // Need to set this to 0 so that our index of -1 gets incremented to 0
    // at first tick.
    this.amiga_counters[channel] = 0;
  }

  loadSilentMODSample(channel) {
    this.loadMODSample(channel, 0, 856);
  }

  getChannelFinetune(channel) {
    // With finetune support off, every channel plays at finetune 0, which
    // is exactly the behaviour from before finetune support.
    if (!this.do_finetune) {
      return 0;
    }
    return this.mod_finetune[channel];
  }

  getTunedPeriod(channel, song_period) {
    // ProTracker's setPeriod: the index of the first entry in the finetune
    // 0 row that the song's period is at least, then the entry at that
    // index in the channel's finetune row. Also used for the 3xx / 5xx target:
    // ProTracker's setTonePorta searches the finetune row itself, which
    // gives the same period for every period in the table.
    const finetune = this.getChannelFinetune(channel);
    // Finetune 0 plays the song's period as it is, as before. (ProTracker
    // would round a period that isn't in the table to one that is.)
    if (finetune == 0) {
      return song_period;
    }
    let index = 0;
    while ((index < 35) && (song_period < this.pt_periods[index])) {
      index++;
    }
    return this.pt_periods[(finetune * 37) + index];
  }

  setMODPeriod(channel, period) {
    this.mod_period[channel] = period;
    this.setMODOutputPeriod(channel, period);
  }

  setMODOutputPeriod(channel, period) {
    // The period actually played. Vibrato varies this around mod_period,
    // without changing mod_period.
    this.mod_output_period[channel] = period;

    const beeb_period_advance = this.beeb_period_advances[period];
    this.beeb_channel_advances_lo[channel] = (beeb_period_advance & 0xFF);
    this.beeb_channel_advances_hi[channel] = (beeb_period_advance >> 8);
  }

  setMODPosition(position) {
    const num_positions = this.num_positions;
    if (position == 0) {
      position = 1;
    } else if (position > num_positions) {
      position = 1;
    }
    this.mod_position = position;
    const pattern_index = this.positions[position - 1];
    const pattern = this.patterns[pattern_index];
    this.mod_pattern_index = pattern_index;
    this.mod_pattern = pattern;
    this.mod_row_index = 0;
  }

  setMODSpeed(speed) {
    // speed, aka. SPD, is the number of 50Hz ticks between pattern rows.
    this.mod_speed = speed;
    this.mod_ticks_counter = 0;
    this.host_samples_per_tick = Math.round(this.rate / 50);
    this.host_samples_counter = this.host_samples_per_tick;
  }

  resetBeeb() {
    this.beeb_sn_cycles_counter = 0;
    this.beeb_sn_write_slot = 0;

    for (let i = 0; i < 4; ++i) {
      // Each carrier starts low, and goes high after (1 + carrier start)
      // ticks of 4us. With a carrier start of 0, all the carriers go high
      // together at the end of the first tick, which is the tick of the
      // first write.
      this.beeb_sn_is_highs[i] = 0;
      // Silent.
      this.beeb_sn_vols[i] = 0xF;
      this.beeb_sn_counters[i] = (1 + this.beeb_sn_carrier_start[i]);
      this.beeb_mod_sample_subindexes[i] = 0;
      this.beeb_channel_advances_lo[i] = 0;
      this.beeb_channel_advances_hi[i] = 0;
      // Don't start with a sample value left over from the last play.
      this.s8_outputs[i] = 0;
    }
  }
}

registerProcessor("modprocessor", MODProcessor);
