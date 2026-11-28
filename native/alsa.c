#include <alsa/asoundlib.h>
#include <node_api.h>
#include <errno.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>

typedef struct { snd_pcm_t *pcm; } playback;

static napi_value alsa_error(napi_env env, int status) {
  napi_throw_error(env, NULL, snd_strerror(status));
  return NULL;
}

static napi_value type_error(napi_env env) {
  napi_throw_type_error(env, NULL, "Invalid ALSA arguments");
  return NULL;
}

static void set_string(napi_env env, napi_value object, const char *key, const char *text) {
  napi_value value;
  napi_create_string_utf8(env, text, NAPI_AUTO_LENGTH, &value);
  napi_set_named_property(env, object, key, value);
}

static void finalize_playback(napi_env env, void *data, void *hint) {
  (void)env;
  (void)hint;
  playback *stream = data;
  if (stream->pcm) snd_pcm_close(stream->pcm);
  free(stream);
}

static napi_value open_playback(napi_env env, napi_callback_info info) {
  napi_value arg, result;
  size_t argc = 1;
  char device[128];
  if (napi_get_cb_info(env, info, &argc, &arg, NULL, NULL) != napi_ok || argc != 1 ||
      napi_get_value_string_utf8(env, arg, device, sizeof(device), NULL) != napi_ok) return type_error(env);
  snd_pcm_t *pcm = NULL;
  int status = snd_pcm_open(&pcm, device, SND_PCM_STREAM_PLAYBACK, 0);
  if (status < 0) return alsa_error(env, status);

  // The plug device converts stereo PCM to the format the card can play.
  status = snd_pcm_set_params(pcm, SND_PCM_FORMAT_S16_LE, SND_PCM_ACCESS_RW_INTERLEAVED, 2, 48000, 1, 60000);
  if (status < 0) {
    snd_pcm_close(pcm);
    return alsa_error(env, status);
  }

  playback *stream = calloc(1, sizeof(*stream));
  if (!stream) {
    snd_pcm_close(pcm);
    return alsa_error(env, -ENOMEM);
  }
  stream->pcm = pcm;
  if (napi_create_external(env, stream, finalize_playback, NULL, &result) != napi_ok) {
    finalize_playback(env, stream, NULL);
    return type_error(env);
  }
  return result;
}

static napi_value write_playback(napi_env env, napi_callback_info info) {
  napi_value args[2];
  size_t argc = 2, size;
  void *handle, *buffer;
  if (napi_get_cb_info(env, info, &argc, args, NULL, NULL) != napi_ok || argc != 2 ||
      napi_get_value_external(env, args[0], &handle) != napi_ok ||
      napi_get_buffer_info(env, args[1], &buffer, &size) != napi_ok || size % 4 != 0) return type_error(env);
  playback *stream = handle;
  if (!stream->pcm) return alsa_error(env, -EBADFD);
  const char *samples = buffer;
  for (size_t written = 0; written < size;) {
    const snd_pcm_sframes_t frames = snd_pcm_writei(stream->pcm, samples + written, (size - written) / 4);
    if (frames < 0) {
      const int status = snd_pcm_recover(stream->pcm, (int)frames, 1);
      if (status < 0) return alsa_error(env, status);
    } else if (!frames) return alsa_error(env, -EIO);
    else written += (size_t)frames * 4;
  }
  return NULL;
}

static napi_value finish_playback(napi_env env, napi_callback_info info) {
  napi_value arg;
  size_t argc = 1;
  void *handle;
  if (napi_get_cb_info(env, info, &argc, &arg, NULL, NULL) != napi_ok || argc != 1 ||
      napi_get_value_external(env, arg, &handle) != napi_ok) return type_error(env);
  playback *stream = handle;
  if (!stream->pcm) return NULL;
  const int status = snd_pcm_drain(stream->pcm);
  snd_pcm_close(stream->pcm);
  stream->pcm = NULL;
  if (status < 0) return alsa_error(env, status);
  return NULL;
}

static napi_value list_outputs(napi_env env, napi_callback_info info) {
  (void)info;
  napi_value result;
  napi_create_array(env, &result);
  unsigned int count = 0;
  int card = -1, status;
  snd_ctl_card_info_t *card_info;
  snd_pcm_info_t *pcm_info;
  snd_ctl_card_info_alloca(&card_info);
  snd_pcm_info_alloca(&pcm_info);
  while ((status = snd_card_next(&card)) >= 0 && card >= 0) {
    char control[24];
    snprintf(control, sizeof(control), "hw:%d", card);
    snd_ctl_t *ctl;
    if (snd_ctl_open(&ctl, control, SND_CTL_NONBLOCK) < 0) continue;
    if (snd_ctl_card_info(ctl, card_info) >= 0) {
      int number = -1;
      while (snd_ctl_pcm_next_device(ctl, &number) >= 0 && number >= 0) {
        snd_pcm_info_set_device(pcm_info, (unsigned int)number);
        snd_pcm_info_set_subdevice(pcm_info, 0);
        snd_pcm_info_set_stream(pcm_info, SND_PCM_STREAM_PLAYBACK);
        if (snd_ctl_pcm_info(ctl, pcm_info) < 0) continue;
        char device[128];
        snprintf(device, sizeof(device), "plughw:CARD=%s,DEV=%d", snd_ctl_card_info_get_id(card_info), number);
        napi_value output;
        napi_create_object(env, &output);
        set_string(env, output, "device", device);
        set_string(env, output, "card", snd_ctl_card_info_get_name(card_info));
        set_string(env, output, "pcm", snd_pcm_info_get_name(pcm_info));
        napi_set_element(env, result, count++, output);
      }
    }
    snd_ctl_close(ctl);
  }
  return status < 0 ? alsa_error(env, status) : result;
}

static int update_master(snd_mixer_elem_t *master, int volume, int mute) {
  if (volume >= 0) {
    long min, max;
    int status = snd_mixer_selem_get_playback_volume_range(master, &min, &max);
    if (status < 0) return status;
    status = snd_mixer_selem_set_playback_volume_all(master, min + lround((max - min) * (volume / 100.0)));
    if (status < 0) return status;
  }
  if (mute >= 0 && snd_mixer_selem_has_playback_switch(master)) {
    return snd_mixer_selem_set_playback_switch_all(master, !mute);
  }
  // A playback level is still usable on DACs without a mute switch.
  return mute >= 0 && volume < 0 ? -ENOTSUP : 0;
}

static int read_master(snd_mixer_elem_t *master, int *volume, bool *muted) {
  long min, max, level;
  const int status = snd_mixer_selem_get_playback_volume_range(master, &min, &max);
  if (status < 0) return status;
  if (max <= min) return -ENOTSUP;
  *volume = 0;
  const bool has_switch = snd_mixer_selem_has_playback_switch(master);
  *muted = has_switch;
  bool found = false;
  for (int channel = 0; channel <= SND_MIXER_SCHN_LAST; channel++) {
    if (!snd_mixer_selem_has_playback_channel(master, channel)) continue;
    if (snd_mixer_selem_get_playback_volume(master, channel, &level) < 0) continue;
    found = true;
    const int percent = (int)lround(100.0 * (level - min) / (max - min));
    if (percent > *volume) *volume = percent;
    int active;
    if (has_switch && snd_mixer_selem_get_playback_switch(master, channel, &active) >= 0 && active) *muted = false;
  }
  return found ? 0 : -ENOTSUP;
}

static napi_value mixer_state(napi_env env, napi_callback_info info) {
  napi_value args[3], result, value;
  size_t argc = 3;
  char device[128];
  int32_t volume, mute;
  if (napi_get_cb_info(env, info, &argc, args, NULL, NULL) != napi_ok || argc != 3 ||
      napi_get_value_string_utf8(env, args[0], device, sizeof(device), NULL) != napi_ok ||
      napi_get_value_int32(env, args[1], &volume) != napi_ok ||
      napi_get_value_int32(env, args[2], &mute) != napi_ok ||
      volume < -1 || volume > 100 || mute < -1 || mute > 1) return type_error(env);
  snd_mixer_t *mixer;
  int status = snd_mixer_open(&mixer, 0);
  if (status < 0) return alsa_error(env, status);
  status = snd_mixer_attach(mixer, device);
  if (status >= 0) status = snd_mixer_selem_register(mixer, NULL, NULL);
  if (status >= 0) status = snd_mixer_load(mixer);
  int current = 0;
  bool muted = false;
  if (status >= 0) {
    snd_mixer_selem_id_t *id;
    snd_mixer_selem_id_alloca(&id);
    snd_mixer_selem_id_set_name(id, "Master");
    snd_mixer_selem_id_set_index(id, 0);
    snd_mixer_elem_t *master = snd_mixer_find_selem(mixer, id);
    if (!master || !snd_mixer_selem_has_playback_volume(master)) status = -ENOTSUP;
    else {
      status = update_master(master, volume, mute);
      if (status >= 0) status = read_master(master, &current, &muted);
    }
  }
  snd_mixer_close(mixer);
  if (status < 0) return alsa_error(env, status);
  napi_create_object(env, &result);
  napi_create_int32(env, current, &value);
  napi_set_named_property(env, result, "volume", value);
  napi_get_boolean(env, muted, &value);
  napi_set_named_property(env, result, "muted", value);
  return result;
}

static napi_value init(napi_env env, napi_value exports) {
  const napi_property_descriptor properties[] = {
    { "open", NULL, open_playback, NULL, NULL, NULL, napi_default, NULL },
    { "write", NULL, write_playback, NULL, NULL, NULL, napi_default, NULL },
    { "drain", NULL, finish_playback, NULL, NULL, NULL, napi_default, NULL },
    { "outputs", NULL, list_outputs, NULL, NULL, NULL, napi_default, NULL },
    { "mixer", NULL, mixer_state, NULL, NULL, NULL, napi_default, NULL },
  };
  napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, init)
