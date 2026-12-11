<template>
  <div class="flex h-full items-center justify-center p-6">
    <div class="w-full max-w-lg text-center">
      <h2 class="mb-3 text-xl text-foreground">
        {{ $t('auth.deleteAccount.deletedTitle') }}
      </h2>
      <p class="m-0 text-muted-foreground">
        {{ $t('auth.deleteAccount.deletedMessage') }}
      </p>
    </div>
  </div>
</template>
