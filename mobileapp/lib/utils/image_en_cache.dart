// lib/utils/image_en_cache.dart
//
// Images distantes gardées sur le téléphone (photos des médecins, logos,
// publicités…) : affichées tout de suite aux visites suivantes, et
// disponibles hors ligne. Remplace `Image.network`, qui ne garde les
// images qu'en mémoire le temps de la session.
//
// Usage : `imageReseau(url, fit: BoxFit.cover, errorBuilder: …)` — mêmes
// paramètres qu'`Image.network`.

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:http/io_client.dart';
import 'package:path_provider/path_provider.dart';

class CacheImages {
  CacheImages._();

  static const int _maxFichiers = 250;
  static const Duration _attente = Duration(seconds: 20);

  static Directory? _dossier;
  static Future<Directory?>? _ouverture;
  static int _ecritures = 0;
  // Un seul téléchargement à la fois par image.
  static final Map<String, Future<Uint8List>> _enCours = {};

  static Future<Directory?> _ouvrir() => _ouverture ??= () async {
        try {
          final base = await getApplicationSupportDirectory();
          final dossier = Directory('${base.path}/cache_images');
          if (!await dossier.exists()) await dossier.create(recursive: true);
          return _dossier = dossier;
        } catch (_) {
          return null;
        }
      }();

  static Future<Uint8List> obtenir(String url) {
    return _enCours[url] ??= _obtenir(url).whenComplete(() => _enCours.remove(url));
  }

  static Future<Uint8List> _obtenir(String url) async {
    final dossier = await _ouvrir();
    final fichier = dossier == null
        ? null
        : File('${dossier.path}/${sha1.convert(utf8.encode(url))}');
    if (fichier != null && await fichier.exists()) {
      final octets = await fichier.readAsBytes();
      if (octets.isNotEmpty) {
        // Marque l'image comme récente (élagage des plus anciennes).
        unawaited(fichier.setLastModified(DateTime.now()).catchError((_) {}));
        return octets;
      }
    }
    final client = IOClient();
    try {
      final reponse = await client.get(Uri.parse(url)).timeout(_attente);
      if (reponse.statusCode != 200 || reponse.bodyBytes.isEmpty) {
        throw Exception('Image indisponible (${reponse.statusCode}) : $url');
      }
      if (fichier != null) {
        unawaited(() async {
          try {
            await fichier.writeAsBytes(reponse.bodyBytes);
            if (++_ecritures >= 30) await _elaguer();
          } catch (_) {
            // Cache de confort seulement.
          }
        }());
      }
      return reponse.bodyBytes;
    } finally {
      client.close();
    }
  }

  static Future<void> _elaguer() async {
    _ecritures = 0;
    final dossier = _dossier;
    if (dossier == null) return;
    try {
      final fichiers = await dossier.list().where((f) => f is File).cast<File>().toList();
      if (fichiers.length <= _maxFichiers) return;
      final dates = {for (final f in fichiers) f: await f.lastModified()};
      fichiers.sort((a, b) => dates[a]!.compareTo(dates[b]!));
      for (final f in fichiers.take(fichiers.length - _maxFichiers)) {
        await f.delete();
      }
    } catch (_) {}
  }
}

/// Fournisseur d'image : disque d'abord, réseau sinon.
@immutable
class ImageEnCache extends ImageProvider<ImageEnCache> {
  final String url;
  final double scale;

  const ImageEnCache(this.url, {this.scale = 1.0});

  @override
  Future<ImageEnCache> obtainKey(ImageConfiguration configuration) =>
      SynchronousFuture<ImageEnCache>(this);

  @override
  ImageStreamCompleter loadImage(ImageEnCache key, ImageDecoderCallback decode) {
    return MultiFrameImageStreamCompleter(
      codec: _charger(decode),
      scale: scale,
      debugLabel: url,
    );
  }

  Future<ui.Codec> _charger(ImageDecoderCallback decode) async {
    final octets = await CacheImages.obtenir(url);
    return decode(await ui.ImmutableBuffer.fromUint8List(octets));
  }

  @override
  bool operator ==(Object other) =>
      other is ImageEnCache && other.url == url && other.scale == scale;

  @override
  int get hashCode => Object.hash(url, scale);

  @override
  String toString() => 'ImageEnCache("$url", scale: $scale)';
}

/// Équivalent d'`Image.network`, avec cache sur le téléphone.
Widget imageReseau(
  String url, {
  Key? key,
  double? width,
  double? height,
  BoxFit? fit,
  AlignmentGeometry alignment = Alignment.center,
  Color? color,
  ImageErrorWidgetBuilder? errorBuilder,
  ImageLoadingBuilder? loadingBuilder,
  ImageFrameBuilder? frameBuilder,
  String? semanticLabel,
  bool excludeFromSemantics = false,
  bool gaplessPlayback = false,
}) {
  return Image(
    key: key,
    image: ImageEnCache(url),
    width: width,
    height: height,
    fit: fit,
    alignment: alignment,
    color: color,
    errorBuilder: errorBuilder,
    loadingBuilder: loadingBuilder,
    frameBuilder: frameBuilder,
    semanticLabel: semanticLabel,
    excludeFromSemantics: excludeFromSemantics,
    gaplessPlayback: gaplessPlayback,
  );
}
