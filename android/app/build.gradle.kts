plugins {
    id("com.android.application") version "8.7.3"
    id("org.jetbrains.kotlin.android") version "2.0.21"
}

// Chave só deste aplicativo pessoal, opcional. Com ela, as atualizações instalam por cima.
// Sem ela, cada montagem usa uma chave temporária e é preciso desinstalar a versão anterior.
val chave = file("jarvis.p12")

android {
    namespace = "br.jarvis.assistente"
    compileSdk = 35

    defaultConfig {
        applicationId = "br.jarvis.assistente"
        minSdk = 29 // Android 10
        targetSdk = 34
        versionCode = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()
        versionName = "1.$versionCode"
    }

    signingConfigs {
        create("jarvis") {
            storeFile = chave
            storeType = "pkcs12"
            storePassword = "android"
            keyAlias = "jarvis"
            keyPassword = "android"
        }
    }
    buildTypes {
        release { signingConfig = signingConfigs.getByName(if (chave.exists()) "jarvis" else "debug") }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    lint { checkReleaseBuilds = false }
}
